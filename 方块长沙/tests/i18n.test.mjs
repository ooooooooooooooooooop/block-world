import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { EN } from '../src/i18n-en.mjs';
import { DEFAULT_LOCALE, getLocale, html, LOCALE_KEY, localizedPack, localizedText, message, preferredGuide, PROGRESS_KEY, readLocale, registerPlaceNames, sanitizeLocale, setLocale, t } from '../src/i18n.mjs';
import { PHOTO_LOOKOUTS, filterPlacesForVisit } from '../src/city-experience.mjs';
import { ITINERARIES } from '../src/itineraries.mjs';
import { resolvePoiGuideChapters } from '../src/audio-guide-v2.mjs';
import { COURT_TRANSIT } from '../src/wuyi-transit.mjs';
import { WUYI_TRANSIT_EXITS } from '../src/place-interactions.mjs';
import { completionReceiptText, itineraryChapter, itineraryFinale, streetPlayControls } from '../src/game-hud.mjs';
import { createFoodPlay } from '../src/food-play.mjs';
import { createRiverPlay, RIVER_CATCH_POOL, riverBenchView } from '../src/river-play.mjs';
import { ACTIVITIES, CURRENCY, PRODUCTS, SHARED_MOBILITY_RATES } from '../src/economy-catalog.mjs';
import { ECONOMY_CODES } from '../src/economy-core.mjs';
import { VEHICLE_CATALOG } from '../src/vehicle-contract.mjs';
import { RENTAL_SHOPS } from '../src/rental-shop.mjs';
import { FURNITURE_CATALOG } from '../src/home-furniture.mjs';
import { ECONOMY_ACTIVITY_DESCRIPTIONS, ECONOMY_ERROR_MESSAGES, ECONOMY_PRODUCT_DESCRIPTIONS, formatCoins, formatEconomyError, VEHICLE_CATEGORY_LABELS } from '../src/economy-ui.mjs';

const pack = name => readFile(new URL('../data/' + name + '.json', import.meta.url), 'utf8').then(JSON.parse);

test('street-life prompts, controls, catches and clock lines render in English', async () => {
  const {spots}=await pack('street-life');
  const food=createFoodPlay(),river=createRiverPlay({rng:()=>0});
  const base={food:food.getState(),river:river.getState()};
  const foodSpots=spots.filter(spot=>spot.interactionKind?.startsWith('food-'));
  const fishing=spots.find(spot=>spot.interactionKind==='river-fishing');
  const bench=spots.find(spot=>spot.interactionKind==='river-bench');
  const tea=spots.find(spot=>spot.kind==='tea');
  const views=[...foodSpots,fishing,bench,tea].map(candidate=>({...base,candidate}));
  views.push(
    {...base,spot:tea},
    {...base,held:{kind:'food'}},
    {...base,held:{kind:'drink',giftable:true}},
    {...base,held:{kind:'toy',usable:true}},
    {...base,toy:{sku:'bubble-wand'}},
    {...base,order:{phase:'ready'}},
    {...base,spot:foodSpots[0],order:{phase:'cooking',interactionKind:foodSpots[0].interactionKind,selections:[]}},
    {...base,spot:foodSpots[0],order:{phase:'ready',interactionKind:foodSpots[0].interactionKind,selections:[]}},
  );
  for(const spot of foodSpots){
    views.push({...base,spot,food:food.getState()});
    food.start(spot,spot);
    views.push({...base,spot,food:food.getState()});
    food.update(3,spot);
    views.push({...base,spot,food:food.getState()});
    food.exit();
  }
  river.enter(fishing);
  views.push({...base,spot:fishing,river:river.getState()});
  river.act('charge-start');
  views.push({...base,spot:fishing,river:river.getState()});
  river.act('cast');
  views.push({...base,spot:fishing,river:river.getState()});
  river.update(1);
  views.push({...base,spot:fishing,river:river.getState()});
  river.update(10);
  views.push({...base,spot:fishing,river:river.getState()});
  river.act('hook');
  views.push({...base,spot:fishing,river:river.getState()});
  for(const reason of ['line-break','hook-slip','missed-bite',null]){
    views.push({...base,spot:fishing,river:{phase:'escaped',escapeReason:reason}});
  }
  for(const caught of RIVER_CATCH_POOL)views.push({...base,spot:fishing,
    river:{phase:'caught',catch:{...caught,weightG:caught.weightG[0],lengthCm:caught.lengthCm[0]},quip:caught.quip}});
  for(const hour of [6,12,18,23])views.push({...base,spot:bench,river:{bench:riverBenchView(hour)}});
  try{
    setLocale('en');
    for(const view of views){
      const {line,buttons}=streetPlayControls(view);
      assert.doesNotMatch([line,...buttons.map(({label})=>label)].join(' '),/\p{Script=Han}/u);
      for(const button of buttons){
        assert.notEqual(button.action,'photo');
        assert.notEqual(button.action,'catch-photo');
      }
    }
  }finally{setLocale(DEFAULT_LOCALE);}
});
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
    assert.doesNotMatch(value, /\p{Script=Han}/u, key);
  }
  const index = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  for (const match of index.matchAll(/>([^<>]+)<|(?:aria-label|title|placeholder|alt|content)="([^"]+)"/g)) {
    const text = (match[1] ?? match[2]).trim();
    if (/\p{Script=Han}/u.test(text) && text !== '简体中文') assert.ok(EN[text], text);
  }
  assert.doesNotMatch(index, /漫游|游览|护照|街头挑战|捏脸/);
  assert.equal(Object.hasOwn(EN, '捏脸'), false);
  assert.equal(Object.hasOwn(EN, '街头挑战'), false);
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

test('city agenda and journal use localized route and photo records', () => {
  const trip = {kind: 'itinerary', id: ITINERARIES[0].id};
  const stops = ITINERARIES[0].stops.length;
  try {
    assert.equal(itineraryChapter('unknown').intro, '按顺序前往这条路线上的各站。');
    assert.equal(completionReceiptText(trip).detail, `已到达 ${stops}/${stops} 站`);
    assert.equal(completionReceiptText({kind: 'photo'}).title, '照片印章已齐全');
    setLocale('en');
    assert.equal(itineraryChapter('unknown').intro, 'Visit the stops along this route in order.');
    assert.equal(completionReceiptText(trip).detail, `${stops}/${stops} stops reached`);
    assert.equal(completionReceiptText({kind: 'photo'}).detail, '5/5 photo stamps recorded');
    const {stats} = itineraryFinale(trip, {distance: 250}, []);
    assert.equal(stats[1], `Route stops reached · ${stops}/${stops}`);
    assert.doesNotMatch(stats.join(' '), /\p{Script=Han}/u);
  } finally {
    setLocale(DEFAULT_LOCALE);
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
    assert.equal(t('滴，共享单车已解锁'), 'Beep! Your shared bike is unlocked.');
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
  assert.deepEqual(seen, new Set(Object.keys(EN)));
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

test('English covers economy products, activities, fishing species, currency and economy error codes', () => {
  assert.equal(Object.keys(ACTIVITIES).length, 2);
  try {
    setLocale('en');
    assert.equal(ECONOMY_PRODUCT_DESCRIPTIONS['hot-milk-tea'], '来一杯鲜奶茶，也能递给身旁的街坊或朋友。');
    assert.equal(t(ECONOMY_PRODUCT_DESCRIPTIONS['hot-milk-tea']), 'Enjoy a fresh milk tea, or share one with a neighbour or friend.');
    assert.doesNotMatch(t(CURRENCY.name), /\p{Script=Han}/u);
    assert.doesNotMatch(formatCoins(42), /\p{Script=Han}/u);
    const mobilityLabels = [
      ...Object.values(VEHICLE_CATEGORY_LABELS),
      ...Object.values(SHARED_MOBILITY_RATES).map(({ name }) => name),
      ...RENTAL_SHOPS.map(({ name }) => name),
      '租车门店', '提车', '还车', '打车', '路边打车', '手机叫车',
      '经济型网约车', '舒适型网约车', '豪华型网约车', '计价器',
      '轮胎', '后悬挂', '原厂轮胎', '原厂后簧',
    ];
    for (const label of mobilityLabels) {
      assert.ok(EN[label], `missing EN label: ${label}`);
      assert.doesNotMatch(t(label), /\p{Script=Han}/u);
    }
    for (const model of Object.values(VEHICLE_CATALOG)) {
      assert.ok(EN[model.name], `missing EN vehicle name: ${model.id}`);
      assert.doesNotMatch(t(model.name), /\p{Script=Han}/u);
      const desc = ECONOMY_PRODUCT_DESCRIPTIONS[model.id];
      const translated = localizedText(desc);
      assert.ok(translated && translated !== (desc?.zh ?? desc), `missing EN vehicle description: ${model.id}`);
      assert.doesNotMatch(translated, /\p{Script=Han}/u, `untranslated vehicle description: ${model.id}`);
    }
    assert.equal(formatEconomyError('RENTAL_SHOP_REQUIRED'), 'Pick up and return this rental at a dedicated rental shop.');
    for (const [sku, product] of Object.entries(PRODUCTS)) {
      const name = t(product.name);
      const description = ECONOMY_PRODUCT_DESCRIPTIONS[sku];
      assert.notEqual(name, product.name, `missing EN product name: ${sku}`);
      assert.doesNotMatch(name, /\p{Script=Han}/u, `untranslated product name: ${name}`);
      if (description) {
        const desc = localizedText(description);
        assert.ok(desc && desc !== (description.zh ?? description), `missing EN product desc: ${sku}`);
        assert.doesNotMatch(desc, /\p{Script=Han}/u, `untranslated product desc: ${desc}`);
      } else {
        assert.ok(['basic-rod', 'plain-bait'].includes(sku), `missing product desc: ${sku}`);
      }
    }
    for (const species of RIVER_CATCH_POOL) {
      const name = t(species.name);
      assert.notEqual(name, species.name, `missing EN catch name: ${species.id}`);
      assert.doesNotMatch(name, /\p{Script=Han}/u, `untranslated catch name: ${name}`);
    }
    for (const [activityId, description] of Object.entries(ECONOMY_ACTIVITY_DESCRIPTIONS)) {
      const activityName = ACTIVITIES[activityId].name;
      const name = t(activityName);
      const desc = t(description);
      assert.notEqual(name, activityName, `missing EN activity name: ${activityId}`);
      assert.doesNotMatch(name, /\p{Script=Han}/u, `untranslated activity name: ${name}`);
      assert.ok(desc && desc !== description, `missing EN activity desc: ${activityId}`);
      assert.doesNotMatch(desc, /\p{Script=Han}/u, `untranslated activity desc: ${desc}`);
    }
    for (const code of Object.values(ECONOMY_CODES)) {
      assert.ok(ECONOMY_ERROR_MESSAGES[code], `missing dedicated error: ${code}`);
      const msg = formatEconomyError(code);
      assert.ok(msg.trim(), `empty error message for ${code}`);
      assert.doesNotMatch(msg, /\p{Script=Han}/u, `untranslated error code ${code}: ${msg}`);
    }
    assert.equal(formatEconomyError('ride_challenge_unavailable'), 'Could not start or update the ride challenge.');
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('account errors and the resend countdown switch language with the form', () => {
  try {
    setLocale('en');
    assert.equal(t('忘记密码？'), 'Forgot password?');
    assert.equal(t('输入您的邮箱或用户名'), 'Enter your email or username');
    assert.equal(t('邮箱、账号或密码有误'), 'Incorrect email, username or password.');
    assert.equal(t('登录确认已过期，请重新登录。'), 'Your sign-in confirmation expired. Sign in again.');
    assert.equal(t('此账号已绑定邮箱，无需重复绑定。'), 'This account already has a linked email address.');
    assert.equal(t('此邮箱已被其他账号使用。'), 'Another account already uses this email address.');
    assert.equal(t('该第三方账号或邮箱存在绑定冲突，请使用原方式登录。'), 'This provider account or email has a linking conflict. Use your original sign-in method.');
    assert.equal(t('该第三方登录方式暂未开启。'), 'This sign-in provider is currently unavailable.');
    assert.equal(message`请在 ${12} 秒后重试`, 'Try again in 12 seconds');
    setLocale(DEFAULT_LOCALE);
    assert.equal(message`请在 ${12} 秒后重试`, '请在 12 秒后重试');
  } finally { setLocale(DEFAULT_LOCALE); }
});

test('English covers all 26 home furniture names, interactions, and shop labels without Han leakage', () => {
  const entries = Object.values(FURNITURE_CATALOG);
  assert.equal(entries.length, 26);
  const shopLabels = ['小窝家具（26 件 · 1:1 长沙市价）', '已购置', '购置家具', '家具'];
  try {
    setLocale('en');
    for (const label of shopLabels) {
      assert.ok(EN[label], `missing EN furniture shop label: ${label}`);
      const translated = t(label);
      assert.notEqual(translated, label, `untranslated furniture shop label: ${label}`);
      assert.doesNotMatch(translated, /[\u4e00-\u9fff]/, `Han leakage in shop label: ${translated}`);
    }
    for (const item of entries) {
      assert.ok(EN[item.name], `missing EN furniture name: ${item.id} (${item.name})`);
      const translatedName = t(item.name);
      assert.notEqual(translatedName, item.name, `untranslated furniture name: ${item.id}`);
      assert.doesNotMatch(translatedName, /[\u4e00-\u9fff]/, `Han leakage in furniture name: ${translatedName}`);
      assert.doesNotMatch(item.category, /[\u4e00-\u9fff]/, `Han leakage in furniture category: ${item.category}`);
      for (const inter of item.interactions) {
        assert.ok(EN[inter.label], `missing EN furniture interaction: ${item.id} (${inter.label})`);
        const translatedLabel = t(inter.label);
        assert.notEqual(translatedLabel, inter.label, `untranslated furniture interaction: ${item.id}`);
        assert.doesNotMatch(translatedLabel, /[\u4e00-\u9fff]/, `Han leakage in furniture interaction: ${translatedLabel}`);
      }
    }
    setLocale(DEFAULT_LOCALE);
    for (const item of entries) {
      assert.equal(t(item.name), item.name);
    }
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});
