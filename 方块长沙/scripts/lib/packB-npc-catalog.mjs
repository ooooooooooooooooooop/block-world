import { createHash } from 'node:crypto';
import { estimateCostUsd } from './poi-narratives-validator.mjs';
import { estimateTtsCostUsd } from './pack2-validator.mjs';

export const PACKB_SCHEMA_VERSION = 2;
export const PACKB_CONTENT_SCOPE = 'expressive-dialogue-only';
export const PACKB_FACTUAL_SOURCE = 'real-changsha-scene-labels-only';
export const PACKB_PROMPT_VERSION = 'v2-packB';
export const PACKB_DEFAULT_TEXT_MODEL = 'gpt-6.2-astra';
export const PACKB_DEFAULT_TTS_MODEL = 'gpt-4o-mini-tts-2025-12-15';
export const PACKB_DIALOGUES_PER_BUCKET = 4;
export const PACKB_EXPECTED_BUCKET_COUNT = 165;
export const PACKB_EXPECTED_DIALOGUE_COUNT = 660;
export const PACKB_EXPECTED_AUDIO_COUNT = 990;
export const PACKB_EXPECTED_ALL_TURN_AUDIO_COUNT = 2640;
export const PACKB_EXPECTED_ALL_TURN_ADDITIONAL_AUDIO_COUNT = 1650;
export const PACKB_SECONDS_PER_CHAR = 0.25;
export const PACKB_OPUS_KBPS = 24;

export const PACKB_TEXT_LIMITS = Object.freeze({
  greeting: Object.freeze([18, 42]),
  followUp: Object.freeze([20, 48]),
  storyTurn: Object.freeze([24, 56]),
  photoLine: Object.freeze([12, 28]),
});

export const PACKB_ROLES = Object.freeze([
  Object.freeze({ roleKey: 'local-elder', role: '老口子', voice: 'ash', manner: '熟稔街坊日常，长沙口吻自然，不拿腔拿调' }),
  Object.freeze({ roleKey: 'shop-assistant', role: '店员', voice: 'coral', manner: '手脚麻利又亲切，聊店里店外的小事，不做营销' }),
  Object.freeze({ roleKey: 'student', role: '学生', voice: 'marin', manner: '轻快真诚，聊课间、社团、自习与同学日常' }),
  Object.freeze({ roleKey: 'traveler', role: '游客', voice: 'alloy', manner: '带着初到长沙的新鲜观察，不写导游词' }),
  Object.freeze({ roleKey: 'photographer', role: '摄影爱好者', voice: 'ballad', manner: '留意光影、路人和取景小动作，不堆砌器材参数' }),
  Object.freeze({ roleKey: 'morning-elder', role: '晨练老人', voice: 'cedar', manner: '舒展平和，聊锻炼、家常与街坊照应' }),
  Object.freeze({ roleKey: 'night-runner', role: '夜跑青年', voice: 'sage', manner: '爽利有活力，聊夜跑、晚风与日常小事' }),
]);

export const PACKB_TIMES = Object.freeze(['day', 'sunset', 'night']);

export const PACKB_ZONES = Object.freeze([
  Object.freeze({ zoneId: 'wuyi', zoneLabel: '五一广场', scene: '商圈街角、骑楼下、路口等候与歇脚时的人声，不指认具体店铺或出入口' }),
  Object.freeze({ zoneId: 'yuelu-academy', zoneLabel: '岳麓山与岳麓书院', scene: '山麓林荫、书院外公共游道与同行闲谈，不断言入内参观或开放安排' }),
  Object.freeze({ zoneId: 'juzizhou', zoneLabel: '橘子洲', scene: '洲上步道、江风、树影与散步人群，不写未经核验的游线细节' }),
  Object.freeze({ zoneId: 'old-street', zoneLabel: '太平街与潮宗街', scene: '老街巷、邻里招呼、路边小吃与手头零活，不虚构历史掌故或商户' }),
  Object.freeze({ zoneId: 'riverfront', zoneLabel: '湘江滨江水岸', scene: '江岸公共步道、晚风、水面光影与歇息闲谈，不断言码头航线或方位' }),
  Object.freeze({ zoneId: 'campus', zoneLabel: '高校校园', scene: '校园公共生活、课间、食堂外与社团闲谈，不编造校名、课程或管理规则' }),
  Object.freeze({ zoneId: 'martyrs-park', zoneLabel: '烈士公园与年嘉湖', scene: '公园林荫、湖畔公共步道、锻炼与家庭散步，不编造场馆信息' }),
  Object.freeze({ zoneId: 'museums', zoneLabel: '文博场馆', scene: '场馆外公共空间的观展后闲谈，不虚构展品、馆内动线、预约或开放信息' }),
  Object.freeze({ zoneId: 'old-neighborhood', zoneLabel: '老社区与街巷', scene: '社区门口、巷内乘凉、买菜归来与邻里搭手，不虚构门牌和小区名称' }),
  Object.freeze({ zoneId: 'urban', zoneLabel: '常规城区', scene: '长沙普通街道、公交站外的日常等候与街角小店，不提供路线、票价或营业信息' }),
]);

// 先从 10×7×3=210 个理论组合中剔除角色时段冲突及缺乏稳定公共场景依据的桶。
// 晨练老人夜间桶（10）与夜跑青年日间/日落桶（20）不纳入本包，而非宣称相关场所关闭。
const ROLE_TIME_EXCLUSIONS = Object.freeze([
  ...PACKB_ZONES.map(({ zoneId }) => `${zoneId}:morning-elder:night`),
  ...PACKB_ZONES.flatMap(({ zoneId }) => [
    `${zoneId}:night-runner:day`,
    `${zoneId}:night-runner:sunset`,
  ]),
]);

const SCENE_EXCLUSIONS = Object.freeze([
  // 文博场馆夜间公共场景不稳定，不据此推断真实开闭馆时间。
  ...['local-elder', 'shop-assistant', 'student', 'traveler', 'photographer', 'night-runner']
    .map((roleKey) => `museums:${roleKey}:night`),
  // 深夜校园只保留学生与夜跑青年，避免硬套早课、带队参观等不合时宜内容。
  ...['local-elder', 'shop-assistant', 'traveler', 'photographer']
    .map((roleKey) => `campus:${roleKey}:night`),
  'martyrs-park:shop-assistant:night',
  'martyrs-park:traveler:night',
  'martyrs-park:photographer:night',
  'yuelu-academy:shop-assistant:night',
  'yuelu-academy:traveler:night',
]);

export const PACKB_EXCLUDED_BUCKET_KEYS = Object.freeze([
  ...new Set([...ROLE_TIME_EXCLUSIONS, ...SCENE_EXCLUSIONS]),
]);

export const PACKB_PILOT_KEYS = Object.freeze([
  'wuyi:shop-assistant:night',
  'yuelu-academy:photographer:sunset',
  'old-street:local-elder:day',
]);

export const PACKB_CLICHE_PATTERNS = Object.freeze([
  '欢迎来到', '亲爱的游客', '各位游客朋友', '大家好，欢迎', '美不胜收',
  '流连忘返', '网红打卡', '打卡圣地', '必去景点', '宝藏打卡', '绝美出片',
  '绝对不容错过', '天花板', '仿佛穿越', '人间烟火气，最抚凡人心',
]);

const BRAND_PATTERN = /茶颜悦色|文和友|超级文和友|费大厨|笨萝卜|黑色经典|墨茉点心局|柠季|古茗|喜茶|星巴克|麦当劳|肯德基|瑞幸|海底捞|炊烟小炒黄牛肉/g;
const CHINESE_DIGITS = '零〇一二两三四五六七八九十百千万亿';
const NUMBER_OR_CN = `(?:\\d+(?:\\.\\d+)?|[${CHINESE_DIGITS}]+)`;

function safeId(value) {
  return String(value).replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
}

export function buildPackBNpcCatalog() {
  const roleByKey = new Map(PACKB_ROLES.map((role) => [role.roleKey, role]));
  const excluded = new Set(PACKB_EXCLUDED_BUCKET_KEYS);
  const items = [];

  for (const zone of PACKB_ZONES) {
    for (const role of PACKB_ROLES) {
      for (const time of PACKB_TIMES) {
        const bucketKey = `${zone.zoneId}:${role.roleKey}:${time}`;
        if (excluded.has(bucketKey)) continue;
        if (!roleByKey.has(role.roleKey)) throw new Error(`未知角色：${role.roleKey}`);
        items.push(Object.freeze({
          key: bucketKey,
          bucketKey,
          bucketSafe: safeId(bucketKey.replace(/:/g, '__')),
          zoneId: zone.zoneId,
          zoneLabel: zone.zoneLabel,
          roleKey: role.roleKey,
          role: role.role,
          voice: role.voice,
          manner: role.manner,
          time,
          count: PACKB_DIALOGUES_PER_BUCKET,
          scene: zone.scene,
          contentScope: PACKB_CONTENT_SCOPE,
        }));
      }
    }
  }

  const byKey = new Map(items.map((item) => [item.key, item]));
  if (items.length !== PACKB_EXPECTED_BUCKET_COUNT || byKey.size !== items.length) {
    throw new Error(`包 B 清册数量或 key 唯一性异常：${items.length}/${byKey.size}`);
  }
  const counts = Object.freeze({
    buckets: items.length,
    dialogues: items.length * PACKB_DIALOGUES_PER_BUCKET,
    audioTargets: items.length * 6,
    excluded: 210 - items.length,
  });
  return { items, buckets: items, byKey, counts };
}

export const PACKB_CATALOG = buildPackBNpcCatalog();

export function buildPackBAudioTargetsForBucket(bucket) {
  const targets = [];
  for (let index = 0; index < PACKB_DIALOGUES_PER_BUCKET; index += 1) {
    const entryNumber = String(index + 1).padStart(2, '0');
    targets.push(Object.freeze({
      key: `${bucket.bucketKey}:${entryNumber}:greeting`,
      bucketKey: bucket.bucketKey,
      entryId: `${bucket.bucketKey}:${entryNumber}`,
      entryIndex: index,
      field: 'greeting',
      clip: `${entryNumber}-greeting`,
      voice: bucket.voice,
      audioPath: `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-greeting.ogg`,
    }));
  }
  for (let index = 0; index < 2; index += 1) {
    const entryNumber = String(index + 1).padStart(2, '0');
    targets.push(Object.freeze({
      key: `${bucket.bucketKey}:${entryNumber}:photoLine`,
      bucketKey: bucket.bucketKey,
      entryId: `${bucket.bucketKey}:${entryNumber}`,
      entryIndex: index,
      field: 'photoLine',
      clip: `${entryNumber}-photoLine`,
      voice: bucket.voice,
      audioPath: `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-photoLine.ogg`,
    }));
  }
  return targets;
}

export function buildPackBAudioTargets(catalog = PACKB_CATALOG) {
  const targets = catalog.items.flatMap(buildPackBAudioTargetsForBucket);
  if (targets.length !== PACKB_EXPECTED_AUDIO_COUNT) {
    throw new Error(`包 B 语音目标数量异常：${targets.length}`);
  }
  return targets;
}

function buildPackBAdditionalTurnVoiceTargetsForBucket(bucket) {
  const targets = [];
  for (let index = 0; index < PACKB_DIALOGUES_PER_BUCKET; index += 1) {
    const entryNumber = String(index + 1).padStart(2, '0');
    for (const field of ['followUp', 'storyTurn']) {
      targets.push(Object.freeze({
        key: `${bucket.bucketKey}:${entryNumber}:${field}`,
        bucketKey: bucket.bucketKey,
        entryId: `${bucket.bucketKey}:${entryNumber}`,
        entryIndex: index,
        field,
        clip: `${entryNumber}-${field}`,
        voice: bucket.voice,
        audioPath: `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-${field}.ogg`,
      }));
    }
  }
  for (let index = 2; index < PACKB_DIALOGUES_PER_BUCKET; index += 1) {
    const entryNumber = String(index + 1).padStart(2, '0');
    targets.push(Object.freeze({
      key: `${bucket.bucketKey}:${entryNumber}:photoLine`,
      bucketKey: bucket.bucketKey,
      entryId: `${bucket.bucketKey}:${entryNumber}`,
      entryIndex: index,
      field: 'photoLine',
      clip: `${entryNumber}-photoLine`,
      voice: bucket.voice,
      audioPath: `assets/audio/npc/${bucket.bucketSafe}/${entryNumber}-photoLine.ogg`,
    }));
  }
  return targets;
}

export function buildPackBAllTurnVoiceTargetsForBucket(bucket) {
  return [
    ...buildPackBAudioTargetsForBucket(bucket),
    ...buildPackBAdditionalTurnVoiceTargetsForBucket(bucket),
  ];
}

export function buildPackBAllTurnVoiceTargets(catalog = PACKB_CATALOG) {
  // 默认 990 条保持为字面数组前缀，确保已有路径、clip 与缓存记录逐项复用。
  const targets = [
    ...buildPackBAudioTargets(catalog),
    ...catalog.items.flatMap(buildPackBAdditionalTurnVoiceTargetsForBucket),
  ];
  if (targets.length !== PACKB_EXPECTED_ALL_TURN_AUDIO_COUNT) {
    throw new Error(`包 B 全四轮语音目标数量异常：${targets.length}`);
  }
  return targets;
}

function addError(errors, code, field, message) {
  errors.push({ code, field, message });
}

function scanPattern(errors, code, fields, pattern, message) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
  for (const { field, text } of fields) {
    const matches = [...text.matchAll(new RegExp(pattern.source, flags))].map((match) => match[0]);
    if (matches.length) addError(errors, code, field, `${message}：${[...new Set(matches)].join('、')}`);
  }
}

export function validatePackBNpcBucket(bucket, draft) {
  const errors = [];
  if (!bucket || typeof bucket !== 'object' || !bucket.bucketKey) {
    return { ok: false, errors: [{ code: 'R1', field: 'bucket', message: '对白桶定义缺失或无效' }] };
  }
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
    return { ok: false, errors: [{ code: 'R1', field: 'draft', message: '稿件必须是包含 entries 的对象' }] };
  }
  if (draft.bucketKey && draft.bucketKey !== bucket.bucketKey) {
    addError(errors, 'R1', 'bucketKey', '稿件 bucketKey 与清册不一致');
  }
  const entries = draft.entries;
  if (!Array.isArray(entries)) {
    addError(errors, 'R1', 'entries', 'entries 必须是数组');
    return { ok: false, errors };
  }
  if (entries.length !== PACKB_DIALOGUES_PER_BUCKET) {
    addError(errors, 'R1', 'entries', `必须恰好包含 ${PACKB_DIALOGUES_PER_BUCKET} 组对白，当前为 ${entries.length} 组`);
  }

  const ids = new Set();
  const greetings = new Map();
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const base = `entries[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      addError(errors, 'R1', base, '每组对白必须是对象');
      continue;
    }
    const expectedId = `${bucket.bucketKey}:${String(index + 1).padStart(2, '0')}`;
    if (entry.id !== expectedId) addError(errors, 'R1', `${base}.id`, `id 必须为 ${expectedId}`);
    if (ids.has(entry.id)) addError(errors, 'R1', `${base}.id`, '对白 id 不得重复');
    ids.add(entry.id);

    const fields = [];
    for (const [name, [minimum, maximum]] of Object.entries(PACKB_TEXT_LIMITS)) {
      const value = entry[name];
      if (typeof value !== 'string' || !value.trim()) {
        addError(errors, 'R1', `${base}.${name}`, `${name} 必填且必须是非空字符串`);
        continue;
      }
      const length = [...value].length;
      if (length < minimum || length > maximum) {
        addError(errors, 'R1', `${base}.${name}`, `字数为 ${length}，必须在 ${minimum}–${maximum} 之间`);
      }
      fields.push({ field: `${base}.${name}`, text: value });
      if (name === 'greeting') {
        const normalized = value.normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/[\s\p{P}\p{S}]+/gu, '');
        if (greetings.has(normalized)) {
          addError(errors, 'R15', `${base}.greeting`, `同桶 greeting 不得重复或仅标点、空白不同（与 entries[${greetings.get(normalized)}] 雷同）`);
        } else {
          greetings.set(normalized, index);
        }
      }
    }
    if (typeof entry.ttsInstructions !== 'string' || !entry.ttsInstructions.trim()) {
      addError(errors, 'R1', `${base}.ttsInstructions`, 'ttsInstructions 必填且必须是非空字符串');
    } else {
      const length = [...entry.ttsInstructions.trim()].length;
      if (length < 12 || length > 240) {
        addError(errors, 'R1', `${base}.ttsInstructions`, `语气导演指令长度为 ${length}，必须在 12–240 之间`);
      }
      if (/[\r\n*#`]|https?:\/\//i.test(entry.ttsInstructions)) {
        addError(errors, 'R10', `${base}.ttsInstructions`, '语气导演指令不得包含换行、Markdown 或 URL');
      }
    }

    scanPattern(errors, 'R2', fields,
      /(?<![\d.])(?:11[1-4]|2[7-9])\.\d+|东经|西经|北纬|南纬|WGS84|经纬度|坐标.{0,12}\d/gi,
      '不得包含经纬度或坐标数字');
    scanPattern(errors, 'R3', fields,
      /\d+号(?:院|楼|栋)?|(?:路|街|巷|大道)\d+号|地铁\d+号线|公交\d+路|[1-9]号口/g,
      '不得包含门牌号或具体公交地铁口');
    scanPattern(errors, 'R4', fields,
      /门票|票价|入园费|收费|免费开放|免门票|免预约|需预约|购票|售票|\d+(?:元|块|RMB|¥)|¥\d+/gi,
      '不得断言票价、预约或收费信息');
    scanPattern(errors, 'R5', fields,
      /\d{1,2}[:：]\d{2}|开放时间|营业时间|闭馆|停止入园|全天开放|24小时开放|(?:上午|下午|早|晚)\d+点/g,
      '不得断言开放时间或闭馆时刻');
    scanPattern(errors, 'R7', fields,
      new RegExp(`(?:${NUMBER_OR_CN}\\s*(?:平方公里|平方千米|平方米|平米|公里|千米|公顷|级台阶|米|亩|㎡|(?:km|m)(?![A-Za-z]))|\\d+\\s*层(?:高|楼)?|海拔|占地|建筑面积)`, 'gi'),
      '不得包含精确尺寸、面积、海拔或楼层');
    scanPattern(errors, 'R8', fields,
      /完整还原|1[:：]1(?:还原|复刻)|高度还原|精细建模|实景复刻|步入(?:馆内|展厅|室内|殿内)|进入(?:展厅|内部|室内)参观|场馆内陈列/g,
      '不得断言完整还原、入内参观或虚构馆内陈列');
    scanPattern(errors, 'R10', fields, /[\r\n*#`]|https?:\/\//gi, '不得包含换行、Markdown 或 URL');
    scanPattern(errors, 'R11', fields, BRAND_PATTERN, '不得植入商业品牌');
    scanPattern(errors, 'R13', fields,
      /(?:东|南|西|北|东南|东北|西南|西北)(?:门|入口|出口)\s*(?:进|入|出|左转|右转|直走|前行|往前走|步行)|(?:从|由)(?:东|南|西|北|东南|东北|西南|西北)(?:门|入口|出口)/g,
      '不得编造具体方位入口或指路信息');
    const cliches = new RegExp(PACKB_CLICHE_PATTERNS.map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
    scanPattern(errors, 'R14', fields, cliches, '不得使用套话或营销腔');
  }

  const seen = new Set();
  const uniqueErrors = errors.filter((error) => {
    const key = `${error.code}|${error.field}|${error.message}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { ok: uniqueErrors.length === 0, errors: uniqueErrors };
}

export function estimatePackBCostUsd(catalog = PACKB_CATALOG, {
  textModel = PACKB_DEFAULT_TEXT_MODEL,
  ttsModel = PACKB_DEFAULT_TTS_MODEL,
  batch = true,
  includePolish = false,
  avgInputTokens = 1250,
  avgOutputTokens = 1150,
  secondsPerChar = PACKB_SECONDS_PER_CHAR,
  opusKbps = PACKB_OPUS_KBPS,
  allTurns = false,
} = {}) {
  const bucketCount = catalog.items.length;
  const dialogueCount = bucketCount * PACKB_DIALOGUES_PER_BUCKET;
  const audioTargets = allTurns
    ? buildPackBAllTurnVoiceTargets(catalog)
    : buildPackBAudioTargets(catalog);
  const charactersFor = (targets) => targets.reduce((sum, target) => {
    const [minimum, maximum] = PACKB_TEXT_LIMITS[target.field];
    return sum + (minimum + maximum) / 2;
  }, 0);
  const characters = charactersFor(audioTargets);
  const minutes = characters * secondsPerChar / 60;
  const additionalCharacters = allTurns
    ? charactersFor(audioTargets.slice(PACKB_EXPECTED_AUDIO_COUNT))
    : 0;
  const additionalMinutes = additionalCharacters * secondsPerChar / 60;
  const draftTextUsd = estimateCostUsd({
    model: textModel, count: bucketCount, batch, avgInputTokens, avgOutputTokens,
  });
  const polishTextUsd = includePolish ? estimateCostUsd({
    model: textModel,
    count: bucketCount,
    batch,
    avgInputTokens: Math.round(avgInputTokens * 1.2),
    avgOutputTokens,
  }) : 0;
  const ttsUsd = estimateTtsCostUsd({ ttsModel, characters, minutes });
  const opusMb = minutes * 60 * (opusKbps * 1000) / 8 / 1_000_000;
  const additionalOpusMb = additionalMinutes * 60 * (opusKbps * 1000) / 8 / 1_000_000;
  return {
    textModel,
    ttsModel,
    batch,
    includePolish,
    allTurns,
    total: {
      bucketCount,
      dialogueCount,
      audioCount: audioTargets.length,
      characters,
      minutes,
      draftTextUsd,
      polishTextUsd,
      textUsd: draftTextUsd + polishTextUsd,
      ttsUsd,
      totalUsd: draftTextUsd + polishTextUsd + ttsUsd,
      opusMb,
      ...(allTurns ? {
        cachedAudioCount: PACKB_EXPECTED_AUDIO_COUNT,
        additionalAudioCount: PACKB_EXPECTED_ALL_TURN_ADDITIONAL_AUDIO_COUNT,
        additionalCharacters,
        additionalMinutes,
        additionalTtsUsd: estimateTtsCostUsd({
          ttsModel, characters: additionalCharacters, minutes: additionalMinutes,
        }),
        additionalOpusMb,
      } : {}),
    },
  };
}

export function sha256Hex(value) {
  return createHash('sha256').update(value).digest('hex');
}
