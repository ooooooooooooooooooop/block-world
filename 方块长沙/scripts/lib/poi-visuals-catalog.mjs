import {
  AUDIO_GUIDE_ALIASES,
  safeAudioId,
  selectAudioGuideTargets,
} from './pack2-validator.mjs';

export const POI_VISUALS_SCHEMA_VERSION = 1;
export const POI_VISUALS_CONTENT_SCOPE = 'expressive-visual-only';
export const POI_VISUALS_FACTUAL_SOURCE = 'pois.json+PHOTO_LOOKOUTS';
export const PILOT_POSTCARD_IDS = Object.freeze(['cs-prd-4bedd46839', 'cs-prd-8fd28c3acb', 'photo:ifs-pair']);
export const PILOT_STAMP_IDS = Object.freeze(['cs-a-2025-0022', 'cs-prd-04272c9c79']);

const TIME_PROMPTS = Object.freeze({
  day: '晴日柔和侧光，空气清亮，色彩温暖而不过曝',
  sunset: '黄昏暖光，天空保留柔和层次，暗部仍清晰细腻',
  night: '温柔夜色，环境光与天空层次清楚，不出现可读灯光字样',
});
const TIME_CAPTIONS = Object.freeze({ day: '晴日', sunset: '黄昏', night: '夜色' });
const POSTCARD_HINTS = Object.freeze([
  '略低视角，以前景枝叶或岸线引导视线，中景突出地标轮廓，远景保留轻盈天空；光线从左后方柔和铺展。',
  '略高的舒缓视角，用地平线与水纹或步道形成纵深，主体略偏离中心；右侧暖光与清冷暗部形成细腻对照。',
]);
const STAMP_HINTS = Object.freeze([
  '方印变体：外框采用对称几何回纹，四角收束，主体剪影稳重居中，印面刀感简洁。',
  '圆印变体：外框采用对称云纹与连续圆弧，主体剪影略微上扬，留白均匀，边缘利落。',
]);

function cleanArtText(value, fallback) {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return fallback;
  // 叙事只提供构图灵感；任何可能诱导模型绘制字符的词都转成纯形体语言。
  return text
    .replace(/馆名|招牌|匾额|碑刻|题字|铭文|文字|字样/g, '建筑轮廓')
    .slice(0, 120);
}

function narrativeFor(poi, narrativesById) {
  const byId = narrativesById?.byId && typeof narrativesById.byId === 'object'
    ? narrativesById.byId
    : narrativesById;
  if (!byId || typeof byId !== 'object') return null;
  if (byId[poi.id]) return byId[poi.id];
  const originalId = Object.entries(AUDIO_GUIDE_ALIASES).find(([, alias]) => alias === poi.id)?.[0];
  return originalId ? byId[originalId] ?? null : null;
}

function artisticInput(poi, narrative) {
  const guide = narrative?.photoGuide ?? {};
  const category = cleanArtText(poi.category, '城市地标');
  return {
    focus: cleanArtText(guide.visualFocus, `${category}的外部轮廓、周边树影与天空层次`),
    time: Object.hasOwn(TIME_PROMPTS, guide.suggestedTime) ? guide.suggestedTime : 'sunset',
    tagline: cleanArtText(narrative?.tagline, '把长沙的城市光影收进一段温暖旅途记忆'),
  };
}

function postcardPrompt(poi, art) {
  return `温暖细腻的像素水彩风长沙纪念明信片插画（cozy pixel-art watercolor travel postcard illustration）。以长沙真实地标「${poi.name}」为艺术题材，仅作氛围与构图表达，不宣称实景测绘、精确复原或空间导览。${TIME_PROMPTS[art.time]}。纯艺术构图灵感：${art.focus}；${art.tagline}。满幅 3:2 横向画面，前景、中景、远景层次分明，像素颗粒与手绘水彩晕染自然融合，色调温暖细腻，主体轮廓清楚。画面中严禁出现任何文字、字母、汉字、数字、水印、招牌文字、标志或 LOGO；所有招牌、匾额、碑刻和屏幕仅绘成完全无字符的抽象色块。严禁白边、画框、边框、纸张边缘、拼贴或分镜。`;
}

function stampPrompt(poi, art) {
  return `精巧复古的中国传统朱砂红像素风纪念印章徽章，主色严格采用朱砂红 #b93b2e 与 #c84b31。以长沙地标「${poi.name}」最具辨识度的建筑或山水极简像素剪影为主体；纯艺术形体灵感：${art.focus}。外绕对称几何回纹或云纹印框，刀刻边缘简洁，高对比度、轮廓清晰，适配深色 #1b302d 界面。严格透明背景（isolated icon centered on transparent background），单一居中徽章，不要展示底卡、纸张、投影或场景。严禁任何汉字、字母、数字、书法文字、印文、水印、招牌文字或 LOGO；匾额与碑刻只能是完全无字符的色块。`;
}

function makePostcard(poi, index, narrativesById) {
  const art = artisticInput(poi, narrativeFor(poi, narrativesById));
  return {
    id: poi.id,
    safeId: safeAudioId(poi.id),
    name: poi.name,
    tier: index < 39 ? 1 : 2,
    size: '1536x1024',
    targetWidth: 640,
    targetHeight: 426,
    prompt: postcardPrompt(poi, art),
    candidateHints: [...POSTCARD_HINTS],
    caption: `${poi.name} · ${TIME_CAPTIONS[art.time]}光影｜艺术明信片，非实景测绘`,
  };
}

function makeStamp(poi, narrativesById) {
  const art = artisticInput(poi, narrativeFor(poi, narrativesById));
  return {
    id: poi.id,
    safeId: safeAudioId(poi.id),
    name: poi.name,
    tier: 1,
    size: '1024x1024',
    targetWidth: 128,
    targetHeight: 128,
    prompt: stampPrompt(poi, art),
    candidateHints: [...STAMP_HINTS],
  };
}

export function buildPoiVisualsCatalog(poisRecords, narrativesById = {}) {
  const targets = selectAudioGuideTargets(poisRecords, { limit: 80 });
  if (targets.length !== 80) throw new Error(`包 4 需要精确 80 处目标，当前仅有 ${targets.length} 处`);
  if (new Set(targets.map((poi) => poi.id)).size !== 80) throw new Error('包 4 目标 ID 必须唯一');
  const postcards = targets.map((poi, index) => makePostcard(poi, index, narrativesById));
  const stamps = targets.slice(0, 39).map((poi) => makeStamp(poi, narrativesById));
  const safeIds = [...postcards, ...stamps].map((item) => item.safeId);
  if (new Set(postcards.map((item) => item.safeId)).size !== 80) throw new Error('明信片 safeId 冲突');
  if (new Set(stamps.map((item) => item.safeId)).size !== 39) throw new Error('朱印 safeId 冲突');
  if (safeIds.some((id) => !id)) throw new Error('包 4 safeId 不得为空');
  return { postcards, stamps };
}
