import { EN } from './i18n-en.mjs';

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
  const translation = Object.hasOwn(EN, key) ? EN[key] : englishNames.get(key);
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
    if (Object.hasOwn(EN, node.data.trim())) text.push([node, node.data]);
  }
  for (const element of document.querySelectorAll('[aria-label],[title],[placeholder],[alt],meta[name="description"]')) {
    for (const attribute of ['aria-label', 'title', 'placeholder', 'alt', 'content']) {
      const value = element.getAttribute(attribute);
      if (value !== null && Object.hasOwn(EN, value)) attributes.push([element, attribute, value]);
    }
  }
  return () => {
    document.documentElement.lang = locale;
    for (const [node, source] of text) if (node.isConnected) node.data = t(source);
    for (const [element, attribute, source] of attributes) element.setAttribute(attribute, t(source));
  };
}
