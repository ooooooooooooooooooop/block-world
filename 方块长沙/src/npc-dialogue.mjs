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

function normalizeDialogueWeather(weather) {
  if (weather === 'rain' || weather === 'rainy' || weather === 'drizzle' || weather === 'light-rain') {
    return 'rain';
  }
  return 'clear';
}

function normalizeDialogueZoneForPool(zoneId) {
  if (zoneId === 'yuelu-academy' || zoneId === 'campus') return 'yuelu';
  if (zoneId === 'juzizhou') return 'riverfront';
  if (zoneId === 'park-culture' || zoneId === 'museums') return 'martyrs-park';
  if (zoneId === 'urban' || zoneId === 'street-default') return 'old-neighborhood';
  return Object.hasOwn(LOCAL_AMBIENT_DIALOGUE_POOL, zoneId) ? zoneId : 'old-neighborhood';
}

function hashDialogueSeed(input) {
  const str = String(input ?? '');
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const LOCAL_AMBIENT_DIALOGUE_POOL = Object.freeze({
  wuyi: Object.freeze({
    day: Object.freeze({
      clear: Object.freeze([
        {
          id: 'wuyi-day-clear-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '刚煮好一锅红茶底，这会儿十点多还不算挤，十五块钱一杯的鲜奶茶正合适带走慢慢喝。',
          followUp: '黄兴路那头早上送货的三轮刚撤，地上干爽，骑辆共享单车一块五能穿好几条街。',
          storyTurn: '我们店早班七点半就开门了，好多赶地铁的熟客顺手带杯热的，比下午排长队省心多了。',
        },
        {
          id: 'wuyi-day-clear-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '莫看五一广场地面上光鲜，我还是习惯拐进旁边巷子嗦碗六块钱的肉丝粉，加个煎蛋才八块。',
          followUp: '大太阳底下走久了口干，去路边冰柜拿瓶两块钱的矿泉水，比进商场绕半天实在。',
          storyTurn: '以前这片老百货门口天天听得到公交报站声，现在地铁口多了，地面上散步倒宽敞些。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'wuyi-day-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '外面落雨哒，进来先抖抖伞咯。今天点热桂圆红枣茶的人特别多，十六块一杯暖手刚好。',
          followUp: '雨天路面滑，共享单车坐垫上全是水，要骑的话记得先找纸巾擦一道。',
          storyTurn: '一到落雨天，店门口屋檐下总是站满等雨停的街坊，大家顺便聊两句菜价就过去了。',
        },
        {
          id: 'wuyi-day-rain-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '长沙这阵雨说来就来，幸亏屋檐宽。刚在早市抢了把三块钱的空心菜，叶子还嫩得很。',
          followUp: '这种天最适合找家老粉店坐着，汤底热气腾腾一端上来，身上潮气一下就散了。',
          storyTurn: '老街坊都晓得，落雨天五一大道车慢，走路反而比打的还准时。',
        },
      ]),
    }),
    night: Object.freeze({
      clear: Object.freeze([
        {
          id: 'wuyi-night-clear-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '晚上九点多还是这么热闹，刚出锅的糯米藕配杯十二块的冰柠檬茶，解腻得很。',
          followUp: '等下十一点地铁快收班了，夜宵摊的炉火才刚旺起来，八块钱一份糖油粑粑刚炸好。',
          storyTurn: '晚班最怕奶油打发不够，好在熟客大多点清爽果茶，边走边喝凉快。',
        },
        {
          id: 'wuyi-night-clear-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '晚上风凉快了，吃完晚饭出来走两步，顺道称半斤五块钱的卤毛豆带回去下茶。',
          followUp: '这会儿霓虹亮起来，路边公交车灯一晃一晃的，慢慢走回巷子里头最舒服。',
          storyTurn: '长沙的夜生活其实不单在酒吧里，巷口摆两张塑料凳子摇蒲扇，一样自在。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'wuyi-night-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '雨夜里风有点凉，要不要来杯热的黑糖姜茶？十三块钱一杯，喝完再去赶末班公交。',
          followUp: '门外地砖积了点水，走过斑马线的时候慢点踩，别溅湿裤脚了。',
          storyTurn: '每次夜里落雨，收摊的摊主都会过来讨杯热水喝，大家互相搭把手就收工了。',
        },
        {
          id: 'wuyi-night-rain-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '雨夜把柏油路洗得发亮，躲在骑楼底下听雨声，比在屋里吹空调还惬意。',
          followUp: '夜宵摊还在撑棚子，十块钱一碗热腾腾的馄饨，汤里撒点猪油和葱花，香得很。',
          storyTurn: '老长沙讲“落雨不赶路”，坐下来喝口热茶，等雨势小了再回屋。',
        },
      ]),
    }),
  }),
  'old-street': Object.freeze({
    day: Object.freeze({
      clear: Object.freeze([
        {
          id: 'old-street-day-clear-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '早上七点半巷口菜担子就摆齐了，本地小白菜两块五一斤，比超市里鲜灵得多。',
          followUp: '往前走几步那家粉店开了二十几年，七块钱一两牛肉粉，酸豆角和剁辣椒随便自己加。',
          storyTurn: '这些麻石板路还是老底子留下来的，晴天晒得暖烘烘，老人家最喜欢搬张竹椅坐门口。',
        },
        {
          id: 'old-street-day-clear-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '老街上午太阳还不毒，我们刚泡好一壶茉莉绿茶，十四块钱一大杯，清苦回甘。',
          followUp: '隔壁铺子刚出笼两块钱一个的葱油粑粑，配无糖茶吃刚好不油腻。',
          storyTurn: '好多住这附近的街坊早上买完菜，习惯顺手带杯茶回家，跟喝凉白开一样自然。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'old-street-day-rain-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '落雨天麻石路有点滑，穿平底鞋慢慢踩。我刚买了两块嫩豆腐，晚上煮个萝卜汤。',
          followUp: '巷子深处那家老茶馆开着门，十块钱坐一上午，听着雨滴打在瓦片上最解乏。',
          storyTurn: '雨天巷子里油烟味和青苔味混在一起，才是老城区最熟稔的味道。',
        },
        {
          id: 'old-street-day-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '下雨天生意反而更稳当，附近住户都点热的酒酿小丸子奶茶，十五块钱一碗暖胃。',
          followUp: '门框边放了伞架，湿伞先搁在门口，进来歇脚不用客气。',
          storyTurn: '老木门一到梅雨季就有点胀，推门的时候得稍微用点力气，这也是老街的脾气。',
        },
      ]),
    }),
    night: Object.freeze({
      clear: Object.freeze([
        {
          id: 'old-street-night-clear-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '天黑了巷子里才清净下来，晚风一吹，端碗凉粉在门墩上慢慢嗦，三块钱一碗透心凉。',
          followUp: '街角那盏路灯刚换了暖黄灯泡，晚归的人远远看到光，心里就踏实了。',
          storyTurn: '晚上十点过后，老街的酒香和卤味顺着墙根飘出来，街坊们见了面都要问一句“吃哒啵”。',
        },
        {
          id: 'old-street-night-clear-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '晚上的桂花乌龙特别香，十二块钱一杯半糖去冰，逛老街拿着不重。',
          followUp: '前面拐角还有修鞋阿叔还没收摊，补个鞋跟也就十来块钱，手艺细得很。',
          storyTurn: '老街夜里不吵，只有木窗透出来的灯光和偶尔路过的电动车铃声。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'old-street-night-rain-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '雨夜喝热茶最巴适，家里泡一壶安化黑茶，配点五块钱的花生米，能坐到半夜。',
          followUp: '巷口积水不大，沿着屋檐根走基本淋不到雨，记得带把伞免得半夜起风。',
          storyTurn: '下雨的夜晚老街静得很，连屋檐滴水都听得一清二楚。',
        },
        {
          id: 'old-street-night-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '雨夜里刚熬好一锅红糖姜母茶，十四块钱一杯热乎乎的，喝完身子立马暖起来。',
          followUp: '外面路滑，骑共享电动车的话速度慢点，安全到家最重要。',
          storyTurn: '每次雨夜打烊前，总有晚归的街坊来带最后一杯热饮，像个老约定一样。',
        },
      ]),
    }),
  }),
  riverfront: Object.freeze({
    day: Object.freeze({
      clear: Object.freeze([
        {
          id: 'riverfront-day-clear-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '今天湘江风不大，水色也清亮。早上沿江边快走一圈，比吃啥补药都管用。',
          followUp: '岸边小卖部有两块钱一瓶的冰水，渴了就买一瓶，坐在石阶上吹会儿江风。',
          storyTurn: '以前看江上货船慢慢吞吞地过，一听汽笛响就晓得快到中午饭点了。',
        },
        {
          id: 'riverfront-day-clear-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '趁没课骑车到江边吹吹风，沿江绿道平顺得很，骑半小时共享单车才花一块五。',
          followUp: '前面树荫底下风最凉快，带了本专业书过来随便翻两页，比待在宿舍舒服。',
          storyTurn: '江边白天人不算挤，偶尔能看见几只水鸟贴着江面飞过去。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'riverfront-day-rain-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '雨天江面上起了一层薄雾，江水看着比晴天更宽。打着伞在步道走两步，空气湿润得很。',
          followUp: '江边风大，伞要抓稳咯，莫让江风一下吹翻过去。',
          storyTurn: '老长沙都晓得“湘江涨水先起雾”，这种绵绵细雨最养江边的柳树。',
        },
        {
          id: 'riverfront-day-rain-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '下雨天江边人少清静，刚在岸上小店买了杯八块钱的热豆浆，捧在手里暖乎乎的。',
          followUp: '石阶湿了有点滑，走下亲水平台的时候踩稳脚下。',
          storyTurn: '听着雨点打在江面上的声音，整个人一下就静下来了。',
        },
      ]),
    }),
    night: Object.freeze({
      clear: Object.freeze([
        {
          id: 'riverfront-night-clear-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '夏秋的晚上，全长沙最凉快的地方就是江边。吃完饭下来吹江风，一分钱不用花。',
          followUp: '这会儿对岸楼上的灯一盏盏亮起来，水波晃着光，坐石阶上发会儿呆最解压。',
          storyTurn: '老街坊晚饭后沿江遛弯能走个五公里，边走边聊明天买啥菜。',
        },
        {
          id: 'riverfront-night-clear-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '晚上和室友坐两块钱公交来江边吹风，顺路买份六块钱的铁板豆腐边走边吃。',
          followUp: '夜里江风比城区低两三度，穿短袖久坐的话可能会觉得有点凉。',
          storyTurn: '赶完作业的晚上来江边走一趟，看着江水慢慢流，心情一下就松快了。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'riverfront-night-rain-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '雨夜江边风凉水汽重，莫吹太久，去前面桥洞或亭子里躲会儿雨，喝口保温杯里的热茶。',
          followUp: '江面上的航标灯在雨雾里一闪一闪的，老远就能看见。',
          storyTurn: '下雨的江夜最安安静静，听得到江水拍岸的闷响。',
        },
        {
          id: 'riverfront-night-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '雨夜江风刺骨，店里刚煮好热腾腾的陈皮白茶，十五块钱一壶能续水，进来坐坐再走咯。',
          followUp: '这会儿江边打车不好等，走上主路坐夜班公交反而稳当。',
          storyTurn: '雨夜里看着窗外江面的灯影，端着热茶最能熬过湿冷天气。',
        },
      ]),
    }),
  }),
  yuelu: Object.freeze({
    day: Object.freeze({
      clear: Object.freeze([
        {
          id: 'yuelu-day-clear-student-1',
          roleKey: 'student',
          role: '高校学生',
          greeting: '刚上完早八出来，在路边摊买了个五块钱的杂粮煎饼加蛋，边走边吃赶去图书馆。',
          followUp: '山脚下树荫密，大中午走着也不晒。想上山的话，走石阶慢点爬不费劲。',
          storyTurn: '河西这边的早点摊永远最懂学生，六块钱一碗拌粉配免费紫菜汤，能管饱到下午。',
        },
        {
          id: 'yuelu-day-clear-elder-1',
          roleKey: 'morning-elder',
          role: '晨练老人',
          greeting: '每天早上六点半进山吸氧，山里头比城区凉快好几度，连水都是甜的。',
          followUp: '山腰有接山泉水的地方，老街坊都提着五升空桶来打水回去泡茶。',
          storyTurn: '爬了三十年岳麓山，哪条林荫道好走、哪棵老枫树什么时候红，闭着眼都摸得清。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'yuelu-day-rain-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '下雨天爬山石阶滑，今天就不往高处去了，在山脚书店门口买杯十块钱的热美式躲雨。',
          followUp: '大学城这边雨天外卖慢，不如自己撑伞下楼到小馆子吃碗十块钱的盖码饭。',
          storyTurn: '落雨天的麓山南路满是树叶清香，踩在湿漉漉的红砖道上很有读书的氛围。',
        },
        {
          id: 'yuelu-day-rain-elder-1',
          roleKey: 'local-elder',
          role: '本地老口子',
          greeting: '山里一下雨就起雾，老远看山头白茫茫一片。今天在山脚亭子里打套拳就回屋。',
          followUp: '石板路长了青苔最滑人，下雨天还是沿大马路边的人行道走稳当。',
          storyTurn: '雨天山林里静，鸟叫声反而比晴天更清脆。',
        },
      ]),
    }),
    night: Object.freeze({
      clear: Object.freeze([
        {
          id: 'yuelu-night-clear-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '图书馆九点半闭馆，出来和同学去后街买份八块钱的炒河粉，加点小米辣香得很。',
          followUp: '晚上麓山南路灯亮堂，骑共享电动车回宿舍十分钟，两块钱就能搞定。',
          storyTurn: '河西的夜宵没有五一广场那么贵，十来块钱就能吃得肚儿圆，是学生党最踏实的幸福。',
        },
        {
          id: 'yuelu-night-clear-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '夜里山风顺着山谷往下吹，比江边还凉爽。山脚下散步听得到虫鸣，舒服得很。',
          followUp: '天黑了就莫往深山林子里钻了，在山脚广场和路灯下溜达溜达最好。',
          storyTurn: '看着一批批大学生毕业又入学，山脚的粉店和文具店倒是一直没怎么变。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'yuelu-night-rain-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '雨夜从自习室出来冷飕飕的，赶紧去巷口买碗七块钱的热汤饺子，喝口热汤再回寝室。',
          followUp: '下雨天路灯照在积水上面反光，过马路注意看两边来车。',
          storyTurn: '雨夜在宿舍楼下屋檐抖干雨伞，顺便跟宿管阿姨聊两句天，特别有烟火气。',
        },
        {
          id: 'yuelu-night-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '雨夜里刚熬好热红茶拿铁，十二块钱学生价，暖暖和和捧回宿舍喝。',
          followUp: '外面还在下毛毛雨，店里有免费纸巾可以擦擦书包和车座。',
          storyTurn: '一到雨夜，好些学生会坐店里赶论文，点一杯热茶就能坐到打烊。',
        },
      ]),
    }),
  }),
  'martyrs-park': Object.freeze({
    day: Object.freeze({
      clear: Object.freeze([
        {
          id: 'martyrs-day-clear-elder-1',
          roleKey: 'morning-elder',
          role: '晨练老人',
          greeting: '公园免门票敞开进，早上六点多年嘉湖边就已经满是打太极和踢毽子的老街坊了。',
          followUp: '湖边跑道一圈差不多三公里，走得微微出汗正好去北门外吃碗六块钱的光头粉。',
          storyTurn: '这么大一片免费公园在市中心，老口子们几十年都把它当自家后院。',
        },
        {
          id: 'martyrs-day-clear-elder-2',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '午后太阳暖和，湖边长椅上坐着晒晒背，水面上微风吹过来一点不闷热。',
          followUp: '自带个保温杯装满茉莉花茶，一分钱不花就能在树荫下消磨一下午。',
          storyTurn: '小时候春天家长就带我们来划船，现在换作我们带小孙子来看湖水。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'martyrs-day-rain-elder-1',
          roleKey: 'morning-elder',
          role: '晨练老人',
          greeting: '落雨天不方便在空地打拳，我们就凑到长廊底下甩甩胳膊、吊吊嗓子，一样舒坦。',
          followUp: '雨点落进年嘉湖里一圈圈起涟漪，木栈道湿了走起来记得放慢脚步。',
          storyTurn: '老伙计们不管刮风下雨每天都要碰个面，一天不见反而心里空落落的。',
        },
        {
          id: 'martyrs-day-rain-elder-2',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '雨天公园里树叶洗得碧绿，空气里全是泥土和樟树叶的清香，深吸一口气神清气爽。',
          followUp: '出门前刚在菜场买了四块钱的嫩丝瓜，等雨停了就提回家炒蛋。',
          storyTurn: '长廊里常有老邻居带副象棋来，雨声当背景，一盘棋能杀到午饭点。',
        },
      ]),
    }),
    night: Object.freeze({
      clear: Object.freeze([
        {
          id: 'martyrs-night-clear-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '晚上吃完饭来公园消消食，湖边晚风凉丝丝的，连蚊虫都比巷子里少。',
          followUp: '主路上的路灯一直亮着，夜跑的年轻人、散步的一家老小各走各的道，互不打扰。',
          storyTurn: '夜里听不到外面车水马龙的喇叭声，只有树影晃动和湖水轻轻拍岸。',
        },
        {
          id: 'martyrs-night-clear-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '晚自习后来公园跑两圈，湖边空气好，跑完去门口买瓶三块钱的冰镇酸梅汤解渴。',
          followUp: '东门出去就是老居民区，夜宵店亮着灯，十块钱能吃上一碗热乎的猪脚粉。',
          storyTurn: '每次心里乱的时候绕着年嘉湖走一圈，吹吹晚风就想通了。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'martyrs-night-rain-elder-1',
          roleKey: 'morning-elder',
          role: '晨练老人',
          greeting: '雨夜里公园安静得很，我打着伞沿主干道走一圈就回，回家刚好烧壶热水泡脚。',
          followUp: '晚上草地泥软，别走捷径踩进泥巴里，老老实实走硬化步道最干净。',
          storyTurn: '雨夜的樟树林散发着淡淡木香，是城里难得的静气。',
        },
        {
          id: 'martyrs-night-rain-elder-2',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '雨不大，在亭子里歇会儿脚，保温杯里的热茶还烫嘴，喝两口再慢慢散步回家。',
          followUp: '门口公交站有遮雨棚，等两块钱的末班车也不用淋湿。',
          storyTurn: '雨夜看着湖面黑沉沉的，只有亭檐滴水嘀嗒嘀嗒响，心特别静。',
        },
      ]),
    }),
  }),
  'old-neighborhood': Object.freeze({
    day: Object.freeze({
      clear: Object.freeze([
        {
          id: 'neighborhood-day-clear-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '早市刚散，拎了半袋两块八一斤的本地番茄和一把香葱，中午炒个番茄鸡蛋最下饭。',
          followUp: '巷口那家粉店七点半以后就要排队了，七块钱一碗猪油拌粉加卤蛋，十块钱以内吃饱。',
          storyTurn: '老社区好就好处在熟人多，楼下晒被子忘收了，邻居顺手就帮忙收进屋檐下。',
        },
        {
          id: 'neighborhood-day-clear-elder-2',
          roleKey: 'morning-elder',
          role: '晨练老人',
          greeting: '早上在社区小广场活动完筋骨，顺便去便民摊剪个头发，十五块钱精精神神。',
          followUp: '今天太阳足，巷子里晾衣绳上全是街坊们晒的腊肉和被单，闻着都是阳光味。',
          storyTurn: '这些红砖老楼虽然没电梯，但邻里间上上下下借个酱油、搭把手提重物，亲热得很。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'neighborhood-day-rain-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '一大早落雨，菜价倒没怎么涨，三块钱一把青菜水灵灵的，买回去煮碗热汤面。',
          followUp: '楼道口有点暗，进来踩稳台阶咯。外面骑车的人多，出巷口注意看左右。',
          storyTurn: '雨天街坊们都在菜店棚子底下挤着挑菜，顺带打听哪家猪肉今天新鲜。',
        },
        {
          id: 'neighborhood-day-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '雨天社区小店里刚煮好热姜奶茶，十块钱一杯街坊价，喝完身上暖和好多。',
          followUp: '门口备了几个塑料袋套湿伞，不用担心把店里地板踩湿。',
          storyTurn: '社区店不图赚大钱，图的就是街坊路过能随时进来喝口热茶、歇歇脚。',
        },
      ]),
    }),
    night: Object.freeze({
      clear: Object.freeze([
        {
          id: 'neighborhood-night-clear-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '晚上七八点，巷子里家家户户炒菜的辣椒香味飘出来，闻着就觉得肚子饿了。',
          followUp: '吃完晚饭下楼摇蒲扇纳凉，顺便去小卖部打两块钱散装酱油，方便得很。',
          storyTurn: '老社区的夜里十点多就慢慢静下来了，只有棋牌室偶尔传来两声洗牌响。',
        },
        {
          id: 'neighborhood-night-clear-student-1',
          roleKey: 'student',
          role: '学生',
          greeting: '租在老社区就是实惠，楼下夜宵摊十二块钱一份炒饭加酸萝卜，分量足到吃不完。',
          followUp: '晚上骑共享单车回来记得停在划线区里，一块五一趟比打车省太多了。',
          storyTurn: '虽然房子老一点，但每天回巷口看到粉店亮着黄灯，就觉得特别有归属感。',
        },
      ]),
      rain: Object.freeze([
        {
          id: 'neighborhood-night-rain-elder-1',
          roleKey: 'local-elder',
          role: '老口子',
          greeting: '雨夜回家最盼着巷口那碗热汤粉，八块钱加个煎蛋，连汤喝完额头微微冒汗。',
          followUp: '雨水顺着老屋檐哗哗流，走巷子贴边慢点走，别踩进松动的砖块水坑里。',
          storyTurn: '外头越冷越落雨，屋里烧壶滚水泡杯热茶，听着雨声睡觉才香。',
        },
        {
          id: 'neighborhood-night-rain-tea-1',
          roleKey: 'tea-clerk',
          role: '茶饮店员',
          greeting: '雨夜里刚温好热豆奶和黑糖茶，九块钱一杯，加班回来的街坊最喜欢带一杯上楼。',
          followUp: '巷口路灯亮着呢，这会儿雨势小了些，撑伞走几步就到家门。',
          storyTurn: '雨夜的灯光映在湿漉漉的院墙上，暖黄暖黄的，看着就让人心里安稳。',
        },
      ]),
    }),
  }),
});

export function pickLocalAmbientDialogue({
  zoneId = 'old-neighborhood',
  role = 'local-elder',
  time = 'day',
  weather = 'clear',
  seed = 0,
} = {}) {
  const normalizedZone = normalizeDialogueZoneForPool(zoneId);
  const normalizedTime = time === 'night' ? 'night' : 'day';
  const normalizedWeather = normalizeDialogueWeather(weather);
  const zonePool = LOCAL_AMBIENT_DIALOGUE_POOL[normalizedZone] ?? LOCAL_AMBIENT_DIALOGUE_POOL['old-neighborhood'];
  const timePool = zonePool[normalizedTime] ?? zonePool.day;
  const entries = timePool[normalizedWeather] ?? timePool.clear;
  if (!Array.isArray(entries) || entries.length === 0) return null;

  const targetRoleKey = roleKey(role);
  const roleMatches = entries.filter((item) => item.roleKey === targetRoleKey);
  const candidates = roleMatches.length > 0 ? roleMatches : entries;
  const seedHash = hashDialogueSeed(`${normalizedZone}:${targetRoleKey}:${normalizedTime}:${normalizedWeather}:${seed >>> 0}`);
  const picked = candidates[seedHash % candidates.length];

  return {
    ...picked,
    zoneId: normalizedZone,
    zoneLabel: DIALOGUE_ZONE_LABELS[normalizedZone] ?? '长沙街头',
    time: normalizedTime,
    weather: normalizedWeather,
    storyTurn: picked.storyTurn ?? null,
    photoLine: null,
    audioPath: null,
    greetingAudioPath: null,
    followUpAudioPath: null,
    storyTurnAudioPath: null,
    photoLineAudioPath: null,
    version: 2,
    bucketKey: `${normalizedZone}:${picked.roleKey}:${normalizedTime}:${normalizedWeather}`,
  };
}

export function createDialoguePicker(doc, fallbackDoc = null, options = {}) {
  const primary = buildBucketPicker(doc);
  const fallback = fallbackDoc ? buildBucketPicker(fallbackDoc) : null;
  const useLocalFallback = options?.useLocalFallback === true;
  const defaultWeather = options?.weather ?? 'clear';
  return {
    pick(pickOptions = {}) {
      const first = primary.hasBuckets ? primary.pick(pickOptions) : null;
      if (first) return first;
      const second = fallback?.hasBuckets ? fallback.pick(pickOptions) : null;
      if (second) return second;
      if (useLocalFallback) {
        return pickLocalAmbientDialogue({
          zoneId: pickOptions?.zoneId,
          role: pickOptions?.role,
          time: pickOptions?.time,
          weather: pickOptions?.weather ?? defaultWeather,
          seed: pickOptions?.npcSeed ?? 0,
        });
      }
      return null;
    },
  };
}
