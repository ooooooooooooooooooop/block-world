import { EN } from './i18n-en.mjs';

const WORKSHOP_EN = {
  '造型分类': 'Appearance categories',
  '身材': 'Body', '五官': 'Face', '发型': 'Hair', '穿搭': 'Outfit', '涂鸦': 'Decals',
  '身高': 'Height', '胖瘦': 'Build', '肩宽': 'Shoulders', '头大小': 'Head size', '腿长': 'Leg length',
  '返回': 'Back', '随机造型': 'Randomize look', '切换动作': 'Change pose',
  '下一步': 'Next', '保存造型': 'Save look', '更换造型': 'Change look',
  '市民名片': 'Resident Card', '长沙 · 五一广场': 'Changsha · Wuyi Square',
  '给自己起个昵称': 'Choose your nickname', '试个长沙昵称': 'Suggest a Changsha nickname',
  '← 返回微调': '← Adjust look', '确认落户 · 进入长沙': 'Settle in Changsha',
  '自定义颜色': 'Custom color', '上衣': 'Top', '鞋': 'Shoes', '帽': 'Hat', '包': 'Bag',
  '五官与肤色在角色创建后固定。': 'Facial features and skin tone are locked after character creation.',
  '饰边': 'Trim', '裤色': 'Pants', '鞋色': 'Shoes', '帽色': 'Hat', '包色': 'Bag',
  '此部位已锁定': 'This color is locked', '原色': 'Original colors', '使用原色': 'Use original color',
  '常用色': 'Palette', '最近使用': 'Recent colors', '暂无记录': 'No recent colors', '取色': 'Picker',
  '铅笔': 'Pencil', '橡皮': 'Eraser', '吸管': 'Sample', '填充': 'Fill', '清空': 'Clear',
  '画笔颜色': 'Ink', '放大': 'Zoom in', '缩小': 'Zoom out', '平移': 'Pan',
  '小辣椒': 'Chili', '橘子洲橘子': 'Island orange', '臭豆腐': 'Stinky tofu', '像素爱心': 'Pixel heart',
  '涂鸦画板。方向键移动，空格绘制。': 'Decal canvas. Use arrow keys to move and Space to draw.',
  '正脸': 'Front', '侧面': 'Side', '背面': 'Back', '步行': 'Walk', '轻跑': 'Jog',
};

const hasTranslation = key => Object.hasOwn(WORKSHOP_EN, key) || Object.hasOwn(EN, key);

export const DEFAULT_LOCALE = 'zh-CN';
export const LOCALE_KEY = 'block-changsha-locale';
export const PROGRESS_KEY = 'block-changsha-progress-v1';
export const TIME_EASTER_EGG_NOTICE = '咔哒——拨动了五一老钟的发条，暂借片刻长沙旧时光！';

export function sanitizeLocale(value) {
  return value === 'en' ? 'en' : DEFAULT_LOCALE;
}

export function readLocale(storage) {
  try {
    const preference = storage.getItem(LOCALE_KEY);
    if (preference !== null) return sanitizeLocale(preference);
    return sanitizeLocale(JSON.parse(storage.getItem(PROGRESS_KEY))?.locale);
  } catch {
    return DEFAULT_LOCALE;
  }
}

let locale = DEFAULT_LOCALE;
const englishNames = new Map();

export const getLocale = () => locale;
export function setLocale(value) {
  locale = sanitizeLocale(value);
  return locale;
}

export function registerPlaceNames(records, narratives) {
  englishNames.clear();
  for (const place of records) {
    const name = narratives?.byId?.[place.id]?.englishName;
    if (name && place.name) englishNames.set(place.name, name);
  }
}

export function localizedPack(chinese, english) {
  return locale === 'en' ? english ?? chinese : chinese;
}

export function localizedText(value) {
  if(typeof value==='string')return t(value);
  return localizedPack(value?.zh??'',value?.en);
}

export function preferredGuide(chapters) {
  return locale === 'en' ? chapters.find(chapter => chapter.entry.language === 'en') : undefined;
}

export function t(source) {
  if (locale !== 'en' || typeof source !== 'string') return source;
  const key = source.trim();
  const translation = Object.hasOwn(WORKSHOP_EN, key) ? WORKSHOP_EN[key] :
    Object.hasOwn(EN, key) ? EN[key] : englishNames.get(key);
  return translation === undefined ? source : source.replace(key, () => translation);
}

export function message(parts, ...values) {
  const key = parts.join('{}');
  if (locale === 'en' && Object.hasOwn(EN, key.trim())) {
    return t(key).replace(/\{(\d+)\}/g, (_, index) => t(values[index]));
  }
  return String.raw({raw: parts}, ...values);
}

const translatedMarkup = new WeakMap();
const htmlEscape = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

// Only translate authored template text and attributes. Interpolated HTML
// and escaped data retain their original values and structure.
export function html(parts, ...values) {
  if (locale !== 'en') return String.raw({raw: parts}, ...values);
  let translated = translatedMarkup.get(parts);
  if (!translated) {
    translated = parts.map(part => part.split(/(<\/?[a-z][\w-]*|[<>"'])/gi).map(chunk => {
      const value = t(chunk);
      return value === chunk ? chunk : htmlEscape(value);
    }).join(''));
    translatedMarkup.set(parts, translated);
  }
  return String.raw({raw: translated}, ...values);
}

export function bindStaticLocale(document) {
  const text = [];
  const attributes = [];
  const walker = document.createTreeWalker(document.documentElement, 4);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (hasTranslation(node.data.trim())) text.push([node, node.data]);
  }
  for (const element of document.querySelectorAll('[aria-label],[title],[placeholder],[alt],meta[name="description"]')) {
    for (const attribute of ['aria-label', 'title', 'placeholder', 'alt', 'content']) {
      const value = element.getAttribute(attribute);
      if (value !== null && hasTranslation(value)) attributes.push([element, attribute, value]);
    }
  }
  return () => {
    document.documentElement.lang = locale;
    for (const [node, source] of text) if (node.isConnected) node.data = t(source);
    for (const [element, attribute, source] of attributes) element.setAttribute(attribute, t(source));
  };
}
