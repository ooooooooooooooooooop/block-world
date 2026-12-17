import fs from 'node:fs';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { SCENIC_DATA } from '../src/scenic-routes.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.openai-cache', 'pack6-art');
const RAW_DIR = path.join(CACHE_DIR, 'raw');
const USAGE_FILE = path.join(CACHE_DIR, 'usage-log.jsonl');
const CATALOG_FILE = path.join(CACHE_DIR, 'catalog.json');

export const PACK6_SCHEMA_VERSION = 1;
export const PACK6_CONTENT_SCOPE = 'expressive-visual-only';
export const PACK6_FACTUAL_SOURCE = 'scenic-routes.mjs+PACKB_ROLES';
export const PACK6_BACKEND = 'magpie';
export const PACK6_DEFAULT_PROVIDER = 'codex';
export const PACK6_DEFAULT_MODEL = 'codex/gpt-image-2';
export const PACK6_DEFAULT_CANDIDATES = 2;
export const PACK6_DEFAULT_CONCURRENCY = 3;
export const PACK6_EXPECTED_BANNER_COUNT = 7;
export const PACK6_EXPECTED_PORTRAIT_COUNT = 14;
export const PACK6_EXPECTED_TOTAL_SLOTS = 21;
export const PACK6_REFERENCE_PROMPT_SUFFIX = 'full-bleed, no border, no text, no watermark, strict 2:1 isometric pixel art matching the reference geometry';

const MAGPIE_MAX_BUFFER = 64 * 1024 * 1024;
const MAGPIE_EXEC_TIMEOUT_MS = 180_000;
const MAGPIE_MAX_RETRIES = 4;
const MAGPIE_MAX_POLL_ATTEMPTS = 24;
const MAGPIE_POLL_INTERVAL_MS = 1_500;

const BANNER_HINTS = Object.freeze([
  '舒展的略高远景视角，以前景枝叶与水岸曲线引导视线，中景层次丰满，远景保留柔和天光与云带。',
  '开阔的平视全景构图，利用水面倒影与步行游道延展纵深，暖金光影与青绿暗部柔和过渡。',
]);

const PORTRAIT_HINTS = Object.freeze([
  '温和自然的正面微侧视角，肩部线条舒展居中，光影从左上方柔和洒下，神态松弛亲切。',
  '略微向右转身的半侧视角，表情生动微带笑意，轮廓受温暖轮廓光勾勒，层次明快。',
]);

const ROUTE_VISUAL_BRIEFS = Object.freeze({
  'orange-isle': Object.freeze({
    time: '黄昏暖金与清风霞光',
    focus: '修长绿洲洲岛、沿江林荫步道、洲头望江亭剪影、宽阔湘江水面波光与远岸朦胧城市天际线',
    mood: '江风舒朗、开阔温暖的洲岛漫游氛围',
  }),
  'yuelu-mountain': Object.freeze({
    time: '晴日午后斜阳穿透林梢',
    focus: '层叠苍翠山麓步道、中式红枫飞檐古亭轮廓、青瓦石阶与登高远望星城江岸的层峦剪影',
    mood: '书香山林与清幽登高的雅致旅途气息',
  }),
  'yanghu-wetland': Object.freeze({
    time: '清晨柔光与微风水面',
    focus: '开阔湿地湖面、蜿蜒亲水木质步桥、茂密芦苇与草洲绿岛、远方白色高塔轮廓倒映水中',
    mood: '湿润宁静、自然野趣的湿地漫步画卷',
  }),
  'houhu-art-park': Object.freeze({
    time: '柔和晴日暖光',
    focus: '静谧湖湾水面、临湖现代坡顶艺术院落群、轻盈弧线湖上步桥与倒映湖面的垂柳光影',
    mood: '轻松惬意、充满艺术气息的湖畔创意街区氛围',
  }),
  'hunan-botanical': Object.freeze({
    time: '明媚春日柔光',
    focus: '樱花湖畔盛放的粉白花树、舒缓花海草坪、林间蜿蜒游道与湖面轻盈花影',
    mood: '生机盎然、明朗温柔的植物园漫步记忆',
  }),
  'meixi-lake': Object.freeze({
    time: '日落晚霞与湖面金辉',
    focus: '宽阔现代湖泊、标志性朱红流线缠绕造型步桥意象、柳堤滨湖步道与远岸流线型现代文化建筑剪影',
    mood: '舒展现代、晚风轻拂的滨湖城市漫游画境',
  }),
});

export const PACK6_ROLES = Object.freeze([
  Object.freeze({
    role: 'local-elder',
    roleLabel: '老口子',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '老口子 · 街坊老伯',
        appearance: '和蔼健谈的长沙本地老伯，利落短发夹杂银丝，穿素雅浅蓝棉布立领短袖衫，颈侧轻搭一条浅米色薄毛巾，面带亲切爽朗的微笑',
      }),
      Object.freeze({
        variant: 'v2',
        title: '老口子 · 街坊阿姨',
        appearance: '精神利落的长沙本地阿姨，齐耳短发整洁，穿柔和米杏色碎花棉麻上衣搭浅黛绿薄开衫，神态熟稔暖和',
      }),
    ]),
  }),
  Object.freeze({
    role: 'shop-assistant',
    roleLabel: '店员',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '店员 · 茶饮小哥',
        appearance: '清爽麻利的年轻男店员，干净短发，穿暖茶棕帆布围裙配米白棉质短袖衬衫，面带真诚友善的笑意',
      }),
      Object.freeze({
        variant: 'v2',
        title: '店员 · 街角姑娘',
        appearance: '温和细心的年轻女店员，清爽高马尾，穿墨绿布艺围裙配浅杏色针织短袖，眼神明亮自然',
      }),
    ]),
  }),
  Object.freeze({
    role: 'student',
    roleLabel: '学生',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '学生 · 岳麓书生',
        appearance: '朝气真诚的大学男生，戴细框圆眼镜，穿浅灰连帽卫衣配深青帆布双肩包背带，微带轻快笑意',
      }),
      Object.freeze({
        variant: 'v2',
        title: '学生 · 校园女生',
        appearance: '轻快文静的大学女生，中短发别着精致小发夹，穿米白针织马甲搭浅蓝翻领衬衫，双肩搭着帆布包带',
      }),
    ]),
  }),
  Object.freeze({
    role: 'traveler',
    roleLabel: '游客',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '游客 · 漫游旅人',
        appearance: '满怀新鲜感的年轻女游客，戴浅卡其布艺渔夫帽，穿温暖姜黄色休闲轻外套，胸前斜挎小巧旅行挂绳包，神情愉悦',
      }),
      Object.freeze({
        variant: 'v2',
        title: '游客 · 背包客',
        appearance: '随性开朗的年轻男游客，蓬松短发，穿浅橄榄绿户外轻便夹克配深棕旅行背包背带，眼神带着兴味',
      }),
    ]),
  }),
  Object.freeze({
    role: 'photographer',
    roleLabel: '摄影爱好者',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '摄影爱好者 · 街拍客',
        appearance: '专注随和的男性摄影爱好者，戴深灰复古鸭舌帽，穿多口袋卡其马甲搭炭灰长袖，颈挂一台复古银黑胶片相机',
      }),
      Object.freeze({
        variant: 'v2',
        title: '摄影爱好者 · 采风女生',
        appearance: '文艺敏锐的女性摄影爱好者，披肩中长发配深棕贝雷帽，穿温暖焦糖色灯芯绒外套，胸前挂着小巧复古旁轴相机',
      }),
    ]),
  }),
  Object.freeze({
    role: 'morning-elder',
    roleLabel: '晨练老人',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '晨练老人 · 公园爷爷',
        appearance: '神清气爽的晨练爷爷，银白短发整齐，穿素白配浅青滚边的中式盘扣太极练功衫，笑容平和舒展',
      }),
      Object.freeze({
        variant: 'v2',
        title: '晨练老人 · 湖畔奶奶',
        appearance: '柔和精干的晨练奶奶，盘发整洁，穿淡藕荷色棉麻中式晨练上衣，神态慈祥安稳',
      }),
    ]),
  }),
  Object.freeze({
    role: 'night-runner',
    roleLabel: '夜跑青年',
    variants: Object.freeze([
      Object.freeze({
        variant: 'v1',
        title: '夜跑青年 · 江岸跑者',
        appearance: '爽利有活力的夜跑男青年，额戴深色透气运动发带，穿深海蓝配淡薄荷绿滚边速干运动衫，颈挂轻便运动耳机',
      }),
      Object.freeze({
        variant: 'v2',
        title: '夜跑青年 · 晚风跑者',
        appearance: '元气洒脱的夜跑女青年，利落高马尾，穿珊瑚橘配浅灰拼色轻薄夜跑防风外套，佩戴小巧运动耳机，笑容明快',
      }),
    ]),
  }),
]);

function redact(value) {
  return String(value ?? '')
    .replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]');
}

function safeId(value) {
  return String(value ?? '')
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function promptHash(prompt) {
  return createHash('sha256').update(prompt).digest('hex');
}

function positiveInteger(value, fallback, label) {
  const number = value == null ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 1) throw new Error(`${label} 必须是正整数`);
  return number;
}

function qualityFlag(flags) {
  const quality = String(flags.quality ?? 'high').trim().toLowerCase();
  if (!['low', 'medium', 'high'].includes(quality)) throw new Error('--quality 仅支持 low、medium 或 high');
  return quality;
}

export function parseFlags(argv) {
  const flags = {};
  let positional = null;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (!argument.startsWith('--')) {
      if (positional) throw new Error(`无法识别参数：${argument}`);
      positional = argument;
      continue;
    }
    const equal = argument.indexOf('=');
    const key = argument.slice(2, equal < 0 ? undefined : equal);
    if (equal >= 0) flags[key] = argument.slice(equal + 1);
    else if (argv[index + 1] && !argv[index + 1].startsWith('--')) flags[key] = argv[++index];
    else flags[key] = true;
  }
  return { positional, flags };
}

async function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function atomicWrite(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { force: true });
  }
}

async function atomicWriteJson(file, value) {
  await atomicWrite(file, `${JSON.stringify(value, null, 2)}\n`);
}

function welcomeCoverPrompt() {
  return '温暖细腻的星城长沙像素水彩全景横幅插画（cozy pixel-art watercolor panoramic banner illustration）。画面自西向东舒展呈现岳麓山苍翠山脊与红枫古亭剪影、宽阔波光粼粼的湘江江面、江心修长绿意盎然的橘子洲洲岛，以及东岸五一商圈错落柔和的现代城市天际线，黄昏暖金与霞光柔和过渡。仅作氛围与城市意象表达，不宣称实景测绘或精确复原。满幅宽屏构图，前景、中景、远景层次分明，像素颗粒与手绘水彩晕染自然融合，色调温润明朗。画面中严禁出现任何文字、字母、汉字、数字、水印、招牌文字、标题或 LOGO；所有建筑立面与灯牌仅绘成完全无字符的抽象色块。严禁白边、画框、边框、拼贴或分镜。';
}

function routeBannerPrompt(area) {
  const brief = ROUTE_VISUAL_BRIEFS[area.id] ?? {
    time: '晴日柔和暖光',
    focus: `${area.name}周边自然山水、公共步行游道与层次柔和的天空倒影`,
    mood: '宁静舒展的城市漫游氛围',
  };
  return `温暖细腻的像素水彩风长沙景区路线全景横幅插画（cozy pixel-art watercolor scenic route banner illustration）。以长沙真实景区「${area.name}」为艺术灵感，仅作氛围与构图表达，不宣称实景测绘、精确复原或空间导览。光影基调：${brief.time}；画面意象：${brief.focus}；整体情绪：${brief.mood}。满幅 3:2 横向宽景构图，前景、中景、远景层次分明，像素颗粒与手绘水彩晕染自然融合，色调温暖细腻，适配深墨绿界面卡片头部展示。画面中严禁出现任何文字、字母、汉字、数字、水印、招牌文字、路牌字符或 LOGO；所有牌匾、指示牌与屏幕仅绘成完全无字符的抽象色块。严禁白边、画框、边框、纸张边缘、拼贴或分镜。`;
}

function portraitPrompt(roleSpec, variantSpec) {
  return `温暖细腻的像素插画风长沙市民半身立绘头像（cozy pixel-art watercolor character bust portrait illustration）。角色设定：${roleSpec.roleLabel}（${variantSpec.title}），外观特征：${variantSpec.appearance}。胸部以上半身头像，人物稳重居中构图，头顶与双耳完整保留在安全留白内不被裁切，边缘线条清晰利落，像素质感细腻与柔和暖色光影自然融合，适配深墨绿 #1b302d 对话框与圆形头像框。严格透明背景或单一纯净纯白背景（isolated character bust centered on transparent background），不要绘制任何背景场景、地面、投影、气泡或底卡。严禁出现任何文字、字母、汉字、数字、水印、边框、画框或 LOGO。`;
}

export function buildPack6ArtCatalog(areas = SCENIC_DATA.areas) {
  if (!Array.isArray(areas) || areas.length !== 6) {
    throw new Error(`包 6A 景区路线清册必须精确来自 src/scenic-routes.mjs 的 6 条实测游线，当前为 ${areas?.length ?? 0} 条`);
  }
  const routeIds = areas.map((area) => area.id);
  if (new Set(routeIds).size !== 6) throw new Error('景区路线 ID 存在重复');

  const banners = [
    {
      id: 'welcome-cover',
      safeId: 'welcome-cover',
      kind: 'banners',
      slotType: 'welcome-cover',
      routeId: null,
      poiId: null,
      name: '星城长沙全景',
      size: '1536x1024',
      targetWidth: 960,
      targetHeight: 540,
      requestedBackground: 'opaque',
      outputPath: 'assets/ui/welcome-cover.webp',
      prompt: welcomeCoverPrompt(),
      candidateHints: [...BANNER_HINTS],
    },
    ...areas.map((area) => {
      const normalizedId = safeId(area.id);
      return {
        id: area.id,
        safeId: normalizedId,
        kind: 'banners',
        slotType: 'route-banner',
        routeId: area.id,
        poiId: area.poiId ?? null,
        name: area.name,
        size: '1536x1024',
        targetWidth: 768,
        targetHeight: 512,
        requestedBackground: 'opaque',
        outputPath: `assets/ui/banners/${normalizedId}.webp`,
        prompt: routeBannerPrompt(area),
        candidateHints: [...BANNER_HINTS],
      };
    }),
  ];

  const portraits = PACK6_ROLES.flatMap((roleSpec) => roleSpec.variants.map((variantSpec) => {
    const id = `${roleSpec.role}-${variantSpec.variant}`;
    const normalizedId = safeId(id);
    return {
      id,
      safeId: normalizedId,
      kind: 'portraits',
      slotType: 'npc-portrait',
      role: roleSpec.role,
      roleLabel: roleSpec.roleLabel,
      variant: variantSpec.variant,
      name: variantSpec.title,
      size: '1024x1024',
      targetWidth: 128,
      targetHeight: 128,
      requestedBackground: 'transparent',
      outputPath: `assets/ui/portraits/${normalizedId}.webp`,
      prompt: portraitPrompt(roleSpec, variantSpec),
      candidateHints: [...PORTRAIT_HINTS],
    };
  }));

  if (banners.length !== PACK6_EXPECTED_BANNER_COUNT) {
    throw new Error(`包 6A 横幅数量必须为 ${PACK6_EXPECTED_BANNER_COUNT}，当前为 ${banners.length}`);
  }
  if (portraits.length !== PACK6_EXPECTED_PORTRAIT_COUNT) {
    throw new Error(`包 6B 路人立绘数量必须为 ${PACK6_EXPECTED_PORTRAIT_COUNT}，当前为 ${portraits.length}`);
  }
  if (new Set(banners.map((item) => item.safeId)).size !== PACK6_EXPECTED_BANNER_COUNT) {
    throw new Error('包 6A 横幅 safeId 冲突');
  }
  if (new Set(portraits.map((item) => item.safeId)).size !== PACK6_EXPECTED_PORTRAIT_COUNT) {
    throw new Error('包 6B 立绘 safeId 冲突');
  }

  return {
    schemaVersion: PACK6_SCHEMA_VERSION,
    contentScope: PACK6_CONTENT_SCOPE,
    factualSource: PACK6_FACTUAL_SOURCE,
    backend: PACK6_BACKEND,
    defaultModel: PACK6_DEFAULT_MODEL,
    routes: areas.map((area) => ({ id: area.id, name: area.name, poiId: area.poiId ?? null })),
    roles: PACK6_ROLES.map((roleSpec) => ({
      role: roleSpec.role,
      roleLabel: roleSpec.roleLabel,
      variants: roleSpec.variants.map((item) => item.variant),
    })),
    banners,
    portraits,
  };
}

export function resolveMagpieModelSpec(model = PACK6_DEFAULT_MODEL) {
  const rawModel = String(model ?? PACK6_DEFAULT_MODEL).trim();
  if (!rawModel) throw new Error('--model 不得为空');
  const providerModel = rawModel.includes('/') ? rawModel : `${PACK6_DEFAULT_PROVIDER}/${rawModel}`;
  return {
    backend: PACK6_BACKEND,
    requestedModel: rawModel,
    providerModel,
  };
}

export function candidatePrompt(item, candidateIndex = 0) {
  const hints = item.candidateHints ?? [];
  if (!hints.length || candidateIndex == null) return item.prompt;
  return `${item.prompt}\n构图变体：${hints[candidateIndex % hints.length]}`;
}

export function buildReferencePrompt(basePrompt, referenceImage = null) {
  const prompt = String(basePrompt ?? '');
  if (!referenceImage) return prompt;
  return `${prompt}\n${PACK6_REFERENCE_PROMPT_SUFFIX}`;
}

export function fileSha256(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

export function computeReferenceCacheKey({
  prompt,
  providerModel,
  quality,
  background,
  referenceSha256 = null,
}) {
  return createHash('sha256')
    .update(JSON.stringify({
      promptHash: promptHash(String(prompt ?? '')),
      providerModel: String(providerModel ?? ''),
      quality: String(quality ?? ''),
      background: String(background ?? ''),
      referenceSha256: referenceSha256 || null,
    }))
    .digest('hex');
}

export function buildRawCandidateFilename(safeId, candidate, referenceSha256 = null) {
  if (referenceSha256) {
    return `${safeId}-c${candidate}-ref-${String(referenceSha256).slice(0, 12)}.png`;
  }
  return `${safeId}-c${candidate}.png`;
}

export function resolveWelcomeCoverReference(items, referenceImage) {
  if (!referenceImage) return null;
  if (!Array.isArray(items) || items.length !== 1 || items[0]?.id !== 'welcome-cover') {
    throw new Error('--reference-image 仅可用于 welcome-cover 槽位（请配合 --only welcome-cover 或 --ids welcome-cover）');
  }
  const resolvedPath = path.resolve(String(referenceImage));
  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    throw new Error(`缺少参考图文件：${resolvedPath}`);
  }
  return {
    path: resolvedPath,
    sha256: fileSha256(resolvedPath),
  };
}

export function resolveReferenceImagesForItems(items, referenceDir) {
  const map = new Map();
  if (!referenceDir) return map;
  const resolvedDir = path.resolve(String(referenceDir));
  if (!fs.existsSync(resolvedDir) || !fs.statSync(resolvedDir).isDirectory()) {
    throw new Error(`--reference-dir 目录不存在：${resolvedDir}`);
  }
  for (const item of items) {
    if (item.kind !== 'banners' || item.slotType !== 'route-banner') {
      throw new Error(`--reference-dir 仅可用于 banners 游线槽位（收到 ${item.kind}:${item.id}）`);
    }
    if (map.has(item.safeId)) continue;
    const refPath = path.join(resolvedDir, `${item.safeId}.png`);
    if (!fs.existsSync(refPath) || !fs.statSync(refPath).isFile()) {
      throw new Error(`缺少参考图（${item.id}）：${refPath}`);
    }
    map.set(item.safeId, {
      path: refPath,
      sha256: fileSha256(refPath),
    });
  }
  return map;
}

export function buildMagpieGenerateArgs({
  prompt,
  model,
  size,
  quality,
  background,
  referenceImage = null,
}) {
  const args = [
    'tool',
    'generate_image',
    '--model', model,
    `--prompt=${prompt}`,
    '--size', size,
    '--quality', quality,
  ];
  if (background) args.push('--background', background);
  if (referenceImage) args.push('--reference_images', String(referenceImage));
  args.push('--json');
  return args;
}

export function selectedRunItems(flags = {}, catalog = buildPack6ArtCatalog()) {
  if (flags.only != null && flags.only !== false) {
    const only = String(flags.only).trim();
    if (!only) throw new Error('--only 不得为空');
    if (only === 'banners') {
      return catalog.banners.filter((item) => item.slotType === 'route-banner');
    }
    const all = [...catalog.banners, ...catalog.portraits];
    const matched = all.filter((item) => item.id === only || item.safeId === only);
    if (!matched.length) throw new Error(`--only 指定的槽位不存在：${only}`);
    return matched;
  }
  const kind = String(flags.kind ?? 'all').trim().toLowerCase();
  if (!['banners', 'portraits', 'all'].includes(kind)) {
    throw new Error('--kind 仅支持 banners、portraits 或 all');
  }
  let items = kind === 'all' ? [...catalog.banners, ...catalog.portraits] : catalog[kind];
  if (kind === 'banners' && flags['reference-dir']) {
    items = items.filter((item) => item.slotType === 'route-banner');
  }
  if (!flags.ids) return items;
  const ids = String(flags.ids).split(',').map((value) => value.trim()).filter(Boolean);
  if (!ids.length) throw new Error('--ids 不得为空');
  const byKey = new Map();
  for (const item of items) {
    for (const key of new Set([item.id, item.safeId])) {
      let bucket = byKey.get(key);
      if (!bucket) {
        bucket = [];
        byKey.set(key, bucket);
      }
      bucket.push(item);
    }
  }
  const selected = ids.flatMap((id) => {
    const matched = byKey.get(id);
    if (!matched?.length) throw new Error(`ID 不在当前 --kind 清册：${id}`);
    return matched;
  });
  return [...new Map(selected.map((item) => [`${item.kind}:${item.id}`, item])).values()];
}

class MagpieError extends Error {
  constructor(message, { unsupportedBackground = false, retryable = true } = {}) {
    super(message);
    this.unsupportedBackground = unsupportedBackground;
    this.retryable = retryable;
  }
}

function isUnsupportedBackgroundMessage(message) {
  return /background|transparent|透明/i.test(String(message ?? ''));
}

function parseJsonPayload(raw) {
  if (raw && typeof raw === 'object') return raw;
  const text = String(raw ?? '').trim();
  if (!text) throw new Error('Magpie 返回为空');
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(text.slice(start, end + 1));
      } catch {
        // fall through
      }
    }
    throw new Error(`Magpie 输出不是合法 JSON：${redact(text).slice(0, 300)}`);
  }
}

function extractAsyncJobId(payload, combinedText) {
  const directCandidates = [
    payload?.id,
    payload?.generation_id,
    payload?.generationId,
    payload?.job_id,
    payload?.jobId,
    payload?.task_id,
    payload?.taskId,
    payload?._meta?.id,
    payload?._meta?.generation_id,
    payload?._meta?.generationId,
    payload?._meta?.['usemagpie.ai/generation_id'],
  ];
  for (const candidate of directCandidates) {
    if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
  }
  const text = String(combinedText ?? '').trim();
  if (!text) return null;
  if (text.startsWith('{') && text.endsWith('}')) {
    try {
      const inner = JSON.parse(text);
      const nested = extractAsyncJobId(inner, '');
      if (nested) return nested;
    } catch {
      // ignore non-JSON text
    }
  }
  const patterns = [
    /generation_result\s+(?:--id(?:=|\s+))?["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
    /generation_result\s*\(\s*(?:id\s*[:=]\s*)?["'`]([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]\s*\)/i,
    /\b(?:generation[_-]?id|job[_-]?id|task[_-]?id)\s*(?:is\s+|:|=)\s*["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
    /\bid\s*(?::|=)\s*["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
    /\bwith\s+id\s+["'`]?([A-Za-z0-9][A-Za-z0-9._:-]{2,})["'`]?/i,
  ];
  const stopWords = new Set(['still', 'being', 'ready', 'wait', 'pending', 'running', 'not', 'the', 'for', 'with', 'use', 'call', 'null', 'undefined', 'true', 'false']);
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match?.[1]) {
      const cleaned = match[1].replace(/[.,;)\]]+$/, '');
      if (cleaned && !stopWords.has(cleaned.toLowerCase())) return cleaned;
    }
  }
  return null;
}

export function parseMagpieImageResponse(raw) {
  const payload = parseJsonPayload(raw);
  const content = Array.isArray(payload?.content) ? payload.content : [];
  const textParts = content
    .filter((entry) => entry && entry.type === 'text' && typeof entry.text === 'string' && entry.text.trim())
    .map((entry) => entry.text.trim());
  const text = textParts.join('\n');

  if (payload?.isError === true || payload?.error) {
    const errorMessage = typeof payload.error === 'string'
      ? payload.error
      : payload.error?.message || text || 'Magpie 工具返回错误';
    return {
      status: 'error',
      message: redact(errorMessage),
      text,
      unsupportedBackground: isUnsupportedBackgroundMessage(errorMessage),
    };
  }

  const metaFiles = Array.isArray(payload?._meta?.['usemagpie.ai/files'])
    ? payload._meta['usemagpie.ai/files']
    : [];
  const fileEntry = metaFiles.find((entry) => entry && typeof entry.url === 'string' && entry.url.trim());
  const contentUrlEntry = content.find(
    (entry) => entry && typeof (entry.url ?? entry.uri) === 'string' && /^https?:\/\//i.test(String(entry.url ?? entry.uri).trim()),
  );
  const fallbackUrl = fileEntry?.url?.trim()
    || (contentUrlEntry ? String(contentUrlEntry.url ?? contentUrlEntry.uri).trim() : null)
    || (typeof payload?.url === 'string' && payload.url.trim() ? payload.url.trim() : null);

  const imageEntry = content.find(
    (entry) => entry && entry.type === 'image' && typeof entry.data === 'string' && entry.data.trim().length > 0,
  );
  if (imageEntry) {
    const stripped = imageEntry.data.trim().replace(/^data:[^;]+;base64,/i, '');
    return {
      status: 'ready',
      source: 'base64',
      data: stripped,
      mimeType: imageEntry.mimeType || 'image/png',
      url: fallbackUrl,
      text,
    };
  }

  if (fallbackUrl) {
    return {
      status: 'ready',
      source: 'url',
      url: fallbackUrl,
      mimeType: fileEntry?.mimeType || contentUrlEntry?.mimeType || 'image/png',
      text,
    };
  }

  const asyncId = extractAsyncJobId(payload, text);
  if (asyncId) {
    return {
      status: 'pending',
      id: asyncId,
      text,
    };
  }

  return {
    status: 'error',
    message: redact(text || 'Magpie 响应缺少图片数据、文件 URL 或异步任务 ID'),
    text,
    unsupportedBackground: isUnsupportedBackgroundMessage(text),
  };
}

async function fetchWithRetry(url, options, retries = MAGPIE_MAX_RETRIES) {
  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      if (attempt >= retries) throw new MagpieError(`Magpie 图片 URL 下载失败：${redact(error?.message ?? error)}`, { retryable: false });
      await delay(750 * (2 ** attempt));
      continue;
    }
    if (response.ok) return response;
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt >= retries) {
      throw new MagpieError(`Magpie 图片 URL 下载失败：HTTP ${response.status}`, { retryable: false });
    }
    await delay(750 * (2 ** attempt));
  }
}

async function defaultExecMagpie(args) {
  try {
    const { stdout } = await execFileAsync('magpie', args, {
      maxBuffer: MAGPIE_MAX_BUFFER,
      windowsHide: true,
      timeout: MAGPIE_EXEC_TIMEOUT_MS,
      encoding: 'utf8',
    });
    return stdout;
  } catch (error) {
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    if (stdout) {
      try {
        parseJsonPayload(stdout);
        return stdout;
      } catch {
        // stdout wasn't JSON
      }
    }
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
    const detail = redact(stderr || stdout || error?.message || String(error)).slice(0, 800);
    throw new MagpieError(`Magpie CLI 执行失败：${detail}`, {
      unsupportedBackground: isUnsupportedBackgroundMessage(detail),
      retryable: !isUnsupportedBackgroundMessage(detail) && error?.code !== 'ENOENT',
    });
  }
}

async function execMagpieWithRetry(args, {
  execMagpie = defaultExecMagpie,
  retries = MAGPIE_MAX_RETRIES,
  retryBaseDelayMs = 1_000,
} = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const stdout = await execMagpie(args);
      const parsed = parseMagpieImageResponse(stdout);
      if (parsed.status === 'error') {
        const retryable = !parsed.unsupportedBackground
          && !/unknown parameter|missing required|not configured|unknown model/i.test(parsed.message);
        throw new MagpieError(parsed.message, {
          unsupportedBackground: parsed.unsupportedBackground,
          retryable,
        });
      }
      return parsed;
    } catch (error) {
      const retryable = error instanceof MagpieError ? error.retryable : true;
      if (!retryable || attempt >= retries) throw error;
      if (retryBaseDelayMs > 0) await delay(retryBaseDelayMs * (2 ** attempt));
    }
  }
}

async function generateViaMagpieOnce({
  prompt,
  model,
  size,
  quality,
  background,
  referenceImage = null,
  execMagpie = defaultExecMagpie,
  fetchImpl = null,
  retries = MAGPIE_MAX_RETRIES,
  retryBaseDelayMs = 1_000,
  pollIntervalMs = MAGPIE_POLL_INTERVAL_MS,
  maxPollAttempts = MAGPIE_MAX_POLL_ATTEMPTS,
}) {
  const args = buildMagpieGenerateArgs({
    prompt,
    model,
    size,
    quality,
    background,
    referenceImage,
  });

  let parsed = await execMagpieWithRetry(args, { execMagpie, retries, retryBaseDelayMs });

  let pollAttempt = 0;
  while (parsed.status === 'pending') {
    pollAttempt += 1;
    if (pollAttempt > maxPollAttempts) {
      throw new MagpieError(`Magpie 异步生图轮询超时（id=${parsed.id}，已轮询 ${maxPollAttempts} 次）`, {
        retryable: false,
      });
    }
    if (pollIntervalMs > 0) await delay(pollIntervalMs);
    parsed = await execMagpieWithRetry(
      ['tool', 'generation_result', '--id', parsed.id, '--json'],
      { execMagpie, retries, retryBaseDelayMs },
    );
  }

  let bytes;
  if (parsed.source === 'base64') {
    bytes = Buffer.from(parsed.data, 'base64');
  } else if (parsed.source === 'url') {
    const response = fetchImpl
      ? await fetchImpl(parsed.url, { method: 'GET' })
      : await fetchWithRetry(parsed.url, { method: 'GET' }, retries);
    if (fetchImpl && !response.ok) {
      throw new MagpieError(`Magpie 图片 URL 下载失败：HTTP ${response.status}`, { retryable: true });
    }
    bytes = Buffer.from(await response.arrayBuffer());
  } else {
    throw new MagpieError('Magpie 生图结果缺少可用图片内容', { retryable: false });
  }
  if (!bytes.length) throw new MagpieError('Magpie 生图响应为空', { retryable: true });

  return {
    bytes,
    usage: {},
    revisedPrompt: null,
    background: background || 'opaque',
    backend: PACK6_BACKEND,
    providerModel: model,
    costUsd: 0,
  };
}

export async function generateViaMagpie(options) {
  const {
    prompt,
    model = PACK6_DEFAULT_MODEL,
    size,
    quality = 'high',
    background = 'opaque',
    referenceImage = null,
    execMagpie = defaultExecMagpie,
    fetchImpl = null,
    retries = MAGPIE_MAX_RETRIES,
    retryBaseDelayMs = 1_000,
    pollIntervalMs = MAGPIE_POLL_INTERVAL_MS,
    maxPollAttempts = MAGPIE_MAX_POLL_ATTEMPTS,
  } = options;
  const { providerModel } = resolveMagpieModelSpec(model);
  try {
    return {
      ...(await generateViaMagpieOnce({
        prompt,
        model: providerModel,
        size,
        quality,
        background,
        referenceImage,
        execMagpie,
        fetchImpl,
        retries,
        retryBaseDelayMs,
        pollIntervalMs,
        maxPollAttempts,
      })),
      transparentFallback: false,
      requestedBackground: background,
    };
  } catch (error) {
    const mayFallback = background === 'transparent'
      && ((error instanceof MagpieError && error.unsupportedBackground) || isUnsupportedBackgroundMessage(error?.message));
    if (!mayFallback) throw error;
    console.warn(`Magpie 模型 ${providerModel} 不接受透明背景，改用 opaque，后处理将自动抠除白底。`);
    return {
      ...(await generateViaMagpieOnce({
        prompt,
        model: providerModel,
        size,
        quality,
        background: 'opaque',
        referenceImage,
        execMagpie,
        fetchImpl,
        retries,
        retryBaseDelayMs,
        pollIntervalMs,
        maxPollAttempts,
      })),
      transparentFallback: true,
      requestedBackground: 'transparent',
    };
  }
}

export function estimatePack6Art(flags = {}, catalog = buildPack6ArtCatalog()) {
  const quality = qualityFlag(flags);
  const candidates = positiveInteger(flags.candidates, PACK6_DEFAULT_CANDIDATES, '--candidates');
  const spec = resolveMagpieModelSpec(flags.model ?? PACK6_DEFAULT_MODEL);
  const bannerSlots = catalog.banners.length;
  const portraitSlots = catalog.portraits.length;
  const totalSlots = bannerSlots + portraitSlots;
  const bannerImages = bannerSlots * candidates;
  const portraitImages = portraitSlots * candidates;
  const totalImages = totalSlots * candidates;
  return {
    backend: PACK6_BACKEND,
    providerModel: spec.providerModel,
    quality,
    candidates,
    bannerSlots,
    portraitSlots,
    totalSlots,
    bannerImages,
    portraitImages,
    totalImages,
    estimatedCostUsd: 0,
  };
}

async function appendUsage(row) {
  await mkdir(CACHE_DIR, { recursive: true });
  await appendFile(USAGE_FILE, `${JSON.stringify({ ts: new Date().toISOString(), ...row })}\n`, 'utf8');
}

async function generateToFile({
  item,
  providerModel,
  quality,
  file,
  candidate,
  force = false,
  referenceImage = null,
  referenceSha256 = null,
  execMagpie = defaultExecMagpie,
  fetchImpl = null,
}) {
  const basePrompt = candidatePrompt(item, candidate - 1);
  const prompt = buildReferencePrompt(basePrompt, referenceImage);
  const hash = promptHash(prompt);
  const requestedBackground = item.requestedBackground;
  const cacheKey = computeReferenceCacheKey({
    prompt,
    providerModel,
    quality,
    background: requestedBackground,
    referenceSha256,
  });
  const metaFile = `${file}.meta.json`;
  const previous = await readJson(metaFile);
  const referenceMatches = referenceSha256
    ? previous?.referenceSha256 === referenceSha256 && previous?.cacheKey === cacheKey
    : !previous?.referenceSha256;
  const cacheValid = !force
    && fs.existsSync(file)
    && previous?.promptHash === hash
    && previous?.providerModel === providerModel
    && previous?.quality === quality
    && previous?.requestedBackground === requestedBackground
    && referenceMatches;
  if (cacheValid) {
    return { skipped: true, costUsd: 0, meta: previous };
  }
  const result = await generateViaMagpie({
    prompt,
    model: providerModel,
    size: item.size,
    quality,
    background: requestedBackground,
    referenceImage,
    execMagpie,
    fetchImpl,
  });
  const meta = {
    id: item.id,
    safeId: item.safeId,
    kind: item.kind,
    slotType: item.slotType,
    candidate,
    backend: PACK6_BACKEND,
    providerModel: result.providerModel,
    quality,
    promptHash: hash,
    cacheKey,
    referenceImage: referenceImage ? path.relative(ROOT, referenceImage).replaceAll(path.sep, '/') : null,
    referenceSha256: referenceSha256 || null,
    prompt,
    size: item.size,
    outputFormat: 'png',
    requestedBackground,
    background: result.background,
    transparentFallback: result.transparentFallback,
    costUsd: 0,
    generatedAt: new Date().toISOString(),
  };
  await atomicWrite(file, result.bytes);
  await atomicWriteJson(metaFile, meta);
  await appendUsage({
    cmd: 'run',
    backend: PACK6_BACKEND,
    id: item.id,
    kind: item.kind,
    candidate,
    providerModel: meta.providerModel,
    quality,
    promptHash: hash,
    cacheKey,
    referenceSha256: referenceSha256 || null,
    costUsd: 0,
  });
  return { skipped: false, costUsd: 0, meta };
}

async function estimateCommand(flags, catalog) {
  const report = estimatePack6Art(flags, catalog);
  console.log(`包 6 离线估算（纯 Magpie 免费通道，无需 .env，model=${report.providerModel}，quality=${report.quality}）：`);
  console.log(`美术槽位：${report.bannerSlots} 张全景横幅（1 欢迎页主封面 + 6 景区路线封面）+ ${report.portraitSlots} 款路人像素立绘（7 角色 × 2 造型）= ${report.totalSlots} 槽。`);
  console.log('类别\t原图尺寸\t成品尺寸\t槽位数\t候选抽数\t原图张数\t预估费用USD');
  console.log(`banners\t1536x1024\t960x540 / 768x512\t${report.bannerSlots}\t${report.candidates}\t${report.bannerImages}\t$0.00`);
  console.log(`portraits\t1024x1024\t128x128 RGBA\t${report.portraitSlots}\t${report.candidates}\t${report.portraitImages}\t$0.00`);
  console.log(`合计：${report.totalSlots} 槽 × ${report.candidates} 抽 = ${report.totalImages} 张免费原图；预估费用 $${report.estimatedCostUsd.toFixed(2)}（Magpie ${report.providerModel}）。`);
}

async function dumpCatalogCommand(flags, catalog) {
  if (flags.stdout) {
    process.stdout.write(`${JSON.stringify(catalog, null, 2)}\n`);
    return;
  }
  await atomicWriteJson(CATALOG_FILE, catalog);
  console.log(`已写出包 6 清册：${path.relative(ROOT, CATALOG_FILE)}（${catalog.banners.length} 横幅 + ${catalog.portraits.length} 头像 = ${catalog.banners.length + catalog.portraits.length} 槽）`);
}

async function runCommand(flags, catalog) {
  const spec = resolveMagpieModelSpec(flags.model ?? PACK6_DEFAULT_MODEL);
  const quality = qualityFlag(flags);
  const candidates = positiveInteger(flags.candidates, PACK6_DEFAULT_CANDIDATES, '--candidates');
  const concurrency = positiveInteger(flags.concurrency, PACK6_DEFAULT_CONCURRENCY, '--concurrency');
  const items = selectedRunItems(flags, catalog);
  if (flags['reference-image'] && flags['reference-dir']) {
    throw new Error('--reference-image 与 --reference-dir 不能同时使用');
  }
  const welcomeRef = resolveWelcomeCoverReference(items, flags['reference-image']);
  const referenceMap = resolveReferenceImagesForItems(items, flags['reference-dir']);
  const tasks = items.flatMap((item) => Array.from({ length: candidates }, (_, index) => ({
    item,
    candidate: index + 1,
  })));
  if (!tasks.length) throw new Error('没有匹配的包 6 生图任务');

  let cursor = 0;
  let completed = 0;
  let skippedCount = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const task = tasks[cursor++];
      const ref = referenceMap.get(task.item.safeId) ?? (task.item.id === 'welcome-cover' ? welcomeRef : null);
      const filename = buildRawCandidateFilename(task.item.safeId, task.candidate, ref?.sha256 ?? null);
      const file = path.join(RAW_DIR, task.item.kind, filename);
      const result = await generateToFile({
        item: task.item,
        providerModel: spec.providerModel,
        quality,
        file,
        candidate: task.candidate,
        force: Boolean(flags.force),
        referenceImage: ref?.path ?? null,
        referenceSha256: ref?.sha256 ?? null,
      });
      completed += 1;
      if (result.skipped) skippedCount += 1;
      console.log(`[${completed}/${tasks.length}] ${result.skipped ? '跳过缓存' : '已生成'} ${task.item.kind}/${task.item.id} c${task.candidate} [magpie:${spec.providerModel}]；$0.00`);
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  console.log(`包 6 免费生图完成（backend=magpie，model=${spec.providerModel}）：${completed}/${tasks.length} 张原图就绪（跳过缓存 ${skippedCount} 张）；核算 $0.00。`);
}

async function main() {
  const catalog = buildPack6ArtCatalog();
  const { positional, flags } = parseFlags(process.argv.slice(2));
  const command = flags.estimate
    ? 'estimate'
    : flags['dump-catalog']
      ? 'dump-catalog'
      : positional;

  if (command === 'estimate') await estimateCommand(flags, catalog);
  else if (command === 'dump-catalog') await dumpCatalogCommand(flags, catalog);
  else if (command === 'run') await runCommand(flags, catalog);
  else {
    throw new Error('用法：--estimate；--dump-catalog [--stdout]；run [--kind banners|portraits|all] [--ids a,b] [--only welcome-cover|banners] [--reference-image <path>] [--reference-dir <dir>] [--candidates 2] [--concurrency 3] [--quality high] [--model codex/gpt-image-2] [--force]');
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error) => {
    console.error(redact(error?.stack ?? error));
    process.exitCode = 1;
  });
}
