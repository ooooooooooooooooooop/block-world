import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { EN } from '../src/i18n-en.mjs';
import { DEFAULT_LOCALE, getLocale, html, LOCALE_KEY, localizedPack, message, preferredGuide, PROGRESS_KEY, readLocale, registerPlaceNames, sanitizeLocale, setLocale, t } from '../src/i18n.mjs';
import { PHOTO_LOOKOUTS, filterPlacesForVisit } from '../src/city-experience.mjs';
import { ITINERARIES } from '../src/itineraries.mjs';
import { resolvePoiGuideChapters } from '../src/audio-guide-v2.mjs';
import { COURT_TRANSIT } from '../src/wuyi-transit.mjs';
import { WUYI_TRANSIT_EXITS } from '../src/place-interactions.mjs';

const pack = name => readFile(new URL('../data/' + name + '.json', import.meta.url), 'utf8').then(JSON.parse);
const storage = values => ({getItem: key => values[key] ?? null});

test('Chinese is the default and invalid preferences return to Chinese', () => {
  assert.equal(getLocale(), 'zh-CN');
  assert.equal(readLocale(storage({})), DEFAULT_LOCALE);
  assert.equal(readLocale(storage({[PROGRESS_KEY]: '{'})), DEFAULT_LOCALE);
  assert.equal(readLocale(storage({[PROGRESS_KEY]: '{"locale":"en"}'})), 'en');
  assert.equal(readLocale(storage({[LOCALE_KEY]: 'bad', [PROGRESS_KEY]: '{"locale":"en"}'})), DEFAULT_LOCALE);
  assert.equal(readLocale({getItem() { throw Error('Storage disabled'); }}), DEFAULT_LOCALE);
  for (const input of [undefined, null, 1, {}, 'EN', ' en ', 'zh', '', 'fr']) {
    assert.equal(sanitizeLocale(input), DEFAULT_LOCALE);
  }
});

test('English covers static UI strings, eight itineraries and five photo stamps', async () => {
  for (const [key, value] of Object.entries(EN)) {
    assert.ok(key.trim() && value.trim(), key);
  }
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const match of index.matchAll(/>([^<>]+)<|(?:aria-label|title|placeholder|alt|content)="([^"]+)"/g)) {
    const text = (match[1] ?? match[2]).trim();
    if (/\p{Script=Han}/u.test(text) && text !== '简体中文') assert.ok(EN[text], text);
  }
  assert.equal(ITINERARIES.length, 8);
  for (const item of ITINERARIES) {
    assert.ok(EN[item.title], item.title);
    for (const stop of item.stops) assert.ok(EN[stop.name], stop.name);
  }
  assert.equal(PHOTO_LOOKOUTS.length, 5);
  for (const goal of PHOTO_LOOKOUTS) {
    for (const field of ['title', 'short', 'detail', 'stamp']) assert.ok(EN[goal[field]], goal.id + ' ' + field);
  }
});

test('locale selects real content packs and round trips without changing data', async () => {
  const [pois, narratives, narrativesEn, radio, radioEn, audio, audioEn] = await Promise.all(
    ['pois','poi-narratives','poi-narratives-en','walk-stories','walk-stories-en','audio-guides-v2','audio-guides-en'].map(pack)
  );
  const id = 'cs-prd-04272c9c79';
  const place = pois.records.find(poi => poi.id === id);
  const chapters = resolvePoiGuideChapters(audio, null, id, audioEn);
  registerPlaceNames(pois.records, narrativesEn);
  const render = () => html`<p aria-label="相册">相册</p><p>${'相册'}</p>`;
  try {
    assert.equal(t('相册'), '相册');
    const original = render();
    assert.equal(localizedPack(radio, radioEn), radio);
    setLocale('en');
    assert.equal(t('· 仅资料'), '· Guide only');
    assert.equal(t('前方有车辆，请稍候。'), 'Vehicle ahead. Please wait.');
    const children = message` · ${2} 个子地点`;
    assert.equal(message`到访 ${1}/${3}${children}${t(' · 已留足迹')}`, 'Visited 1/3 · 2 sublocations · Trail recorded');
    assert.equal(localizedPack(radio, radioEn), radioEn);
    assert.equal(localizedPack(narratives, narrativesEn), narrativesEn);
    assert.equal(localizedPack(radio, null), radio);
    assert.equal(preferredGuide(chapters).entry.language, 'en');
    assert.equal(t(place.name), narrativesEn.byId[id].englishName);
    assert.ok(filterPlacesForVisit(pois.records,t(place.name),'',null,p=>[t(p.name)]).includes(place));
    assert.equal(message`显示 ${2} 张，共 ${3} 张`, 'Showing 2 of 3 photos');
    assert.equal(message`${'收听'}${'主章'}语音导览（约 ${45} 秒）`, 'Play guide Main (about 45 sec)');
    assert.equal(t(' · 画面主体：') + [t('国金中心'), t('平和堂')].join(', '), ' · In frame: ' + t('国金中心') + ', ' + t('平和堂'));
    const twoStamps = PHOTO_LOOKOUTS.slice(0, 2).map(goal => t(goal.stamp)).join(', ');
    assert.equal(message`照片已存入相册 · 留下「${twoStamps}」`, `Photo saved · Earned “${twoStamps}”`);
    assert.equal(render(), '<p aria-label="Album">Album</p><p>相册</p>');
    setLocale('zh-CN');
    assert.equal(render(), original);
    assert.equal(preferredGuide(chapters), undefined);
    assert.equal(t(place.name), place.name);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('English covers 6C/hall/6D underground guide, minimap badges and return-to-surface copy', () => {
  const keys = [
    ...COURT_TRANSIT.rooms.map(room => room.level),
    ...COURT_TRANSIT.rooms.map(room => room.objectName),
    ...Object.values(WUYI_TRANSIT_EXITS),
    '五一广场地下 6C–6D 公共连接（估算重建，乘车区域与站台未建）。6C 通往下沉庭院，6D 通往商业 G2。',
    '五一广场地下公共连接 · 估算重建，非实测站厅',
    '已建公共出口',
    '返回地面',
    '五一广场地面出口',
    '已规划返回地面路线，请沿通道与楼梯步行返回地面。',
    '地下 · B1',
    '地下 · G2',
    '地下 · B1/G2',
    '下沉层',
    '地下通道',
  ];
  try {
    setLocale('en');
    for (const key of keys) {
      assert.ok(EN[key], `missing EN key: ${key}`);
      const translated = t(key);
      assert.notEqual(translated, key);
      assert.doesNotMatch(translated, /\p{Script=Han}/u, `untranslated Han in: ${translated}`);
    }
    const exitLine = message`${'6C'} 出口 · 通往${WUYI_TRANSIT_EXITS['6C']}`;
    assert.equal(exitLine, 'Exit 6C · To Sunken Courtyard');
    const distLine = message`约 ${42} 米 · 沿现有通道与楼梯返回地面。`;
    assert.equal(distLine, 'About 42 m · Follow the existing passage and stairs back to ground level.');
    setLocale('zh-CN');
    for (const key of keys) assert.equal(t(key), key);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('English covers core Changsha landmarks and commercial places without duplicate EN keys', async () => {
  const source = await readFile(new URL('../src/i18n-en.mjs', import.meta.url), 'utf8');
  const seen = new Set();
  for (const match of source.matchAll(/^\s*"((?:\\.|[^"\\])*)":/gm)) {
    const key = JSON.parse(`"${match[1]}"`);
    assert.equal(seen.has(key), false, `duplicate EN key: ${key}`);
    seen.add(key);
  }
  const corePlaces = [
    '平和堂百货', '长沙IFS', '长沙国金中心', '五一广场钢廊架', '新世界百货', '王府井百货',
    '黄兴南路步行商业街', '坡子街', '火宫殿', '杜甫江阁', '橘子洲', '岳麓山', '爱晚亭',
    '天心阁', '潮宗街', '太平老街', '大西门', '乾益升粮栈', '航务局湘江公司办事处旧址',
    '湘江风光带', '长沙府城',
  ];
  try {
    setLocale('en');
    for (const name of corePlaces) {
      assert.ok(EN[name], `missing EN place key: ${name}`);
      const translated = t(name);
      assert.notEqual(translated, name);
      assert.doesNotMatch(translated, /\p{Script=Han}/u, `untranslated Han in: ${translated}`);
    }
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});
