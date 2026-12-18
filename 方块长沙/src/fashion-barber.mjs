import streetLife from '../data/street-life.json' with { type: 'json' };
import { CHARACTER_V2_OPTIONS, createCharacterCreationSession } from './character-creator-v2.mjs';

function serviceShop(id, name, anchorId, radiusMeters) {
  const { x, z, district } = streetLife.spots.find(spot => spot.id === anchorId);
  return Object.freeze({ id, name, anchorId, district, x, z, radiusMeters, estimated: true });
}

export const BARBER_SHOP = serviceShop('xingcheng-barber', '星城理发铺', 'taiping-noodles', 7);
export const FASHION_SHOP = serviceShop('wuyi-fashion', '五一潮服馆', 'wuyi-tea', 8);
export const SERVICE_SHOPS = Object.freeze([BARBER_SHOP, FASHION_SHOP]);

function haircut(id, name, priceYuan, fields, extra = {}) {
  return Object.freeze({ id, name, priceYuan, fields: Object.freeze(fields), ...extra });
}

export const BARBER_SERVICES = Object.freeze([
  haircut('trim', '清爽修剪', 38, ['hairStyle']),
  haircut('styled-cut', '精致造型剪', 68, ['hairStyle']),
  haircut('dye', '潮流染发', 168, ['hairColor']),
  haircut('perm-and-dye', '造型烫染套餐', 228, ['hairStyle', 'hairColor']),
]);

export const BARBER_STYLE_PRESETS = Object.freeze([
  haircut('fresh-layered-crop', '清爽碎盖造型', 48, ['hairStyle'], {
    category: 'campus-street',
    presetAppearance: Object.freeze({ hairStyle: 5 }),
    description: '长沙街头少年感清爽碎盖，修剪层次利落好打理',
  }),
  haircut('campus-high-ponytail', '活力高马尾造型', 68, ['hairStyle'], {
    category: 'campus-street',
    presetAppearance: Object.freeze({ hairStyle: 7 }),
    description: '操场运动与夏日逛街百搭高马尾精修造型',
  }),
  haircut('signature-ponytail-care', '清爽碎盖/高马尾精修护理', 88, ['hairStyle'], {
    category: 'campus-street',
    presetAppearance: Object.freeze({ hairStyle: 7 }),
    description: '造型精修搭配顺滑护理，日常出门自然蓬松',
  }),
]);

export const ALL_BARBER_SERVICES = Object.freeze([...BARBER_SERVICES, ...BARBER_STYLE_PRESETS]);

function garment(id, name, priceYuan, appearance, extra = {}) {
  return Object.freeze({ id, name, priceYuan, appearance: Object.freeze(appearance), ...extra });
}

export const FASHION_ITEMS = Object.freeze([
  garment('cotton-tee', '基础纯棉 T 恤', 79, { top: 0, shirtColor: 0 }),
  garment('retro-sunglasses', '复古墨镜', 89, { glasses: 3 }),
  garment('crossbody-bag', '街头斜挎包', 129, { backpack: 2 }),
  garment('heavyweight-hoodie', '重磅连帽卫衣', 189, { top: 5, shirtColor: 2 }),
  garment('windproof-jacket', '机能防风冲锋衣', 329, { top: 9, shirtColor: 4 }),
  garment('cargo-trousers', '多袋工装长裤', 159, { bottoms: 2 }),
  garment('canvas-sneakers', '低帮帆布鞋', 119, { shoes: 1 }),
  garment('canvas-cap', '水洗棉鸭舌帽', 59, { hat: 1 }),
  garment('silver-studs', '银色小耳钉', 69, { earrings: 1 }),
  garment('retro-campus-jacket', '复古校服风运动外套', 169, { top: 1 }, {
    category: 'campus-street',
    description: '长沙中学经典蓝白宽版校服风运动外套，透气百搭',
  }),
  garment('ice-silk-sleeves', '冰丝防晒袖套', 29, {}, {
    category: 'campus-street',
    accessory: 'ice-silk-sleeves',
    description: '长沙夏日骑行与逛街必备 UPF50+ 冰感防晒袖套',
  }),
  garment('sun-bucket-hat', '渔夫防晒帽', 49, { hat: 2 }, {
    category: 'campus-street',
    description: '宽檐透气防晒渔夫帽，橘子洲烈日漫步好搭档',
  }),
]);

export function getShopCatalog(shopId) {
  if (shopId === BARBER_SHOP.id) return ALL_BARBER_SERVICES;
  if (shopId === FASHION_SHOP.id) return FASHION_ITEMS;
  return Object.freeze([]);
}

export function isNearServiceShop(playerPos, shopId) {
  if (!playerPos || typeof playerPos !== 'object' || typeof shopId !== 'string') return false;
  const shop = SERVICE_SHOPS.find(entry => entry.id === shopId);
  return Boolean(shop && Number.isFinite(playerPos.x) && Number.isFinite(playerPos.z) &&
    Math.hypot(playerPos.x - shop.x, playerPos.z - shop.z) <= shop.radiusMeters);
}

const fail = code => ({ ok: false, code });

// Returns a transaction calculation; the store should read balance and identity
// and apply the entire result within its write transaction.
export function quoteServiceTransaction(request = {}) {
  if (!request || typeof request !== 'object') return fail('INVALID_OPTION');
  const { shopId, itemId, playerPos, balance, appearance, changes = {} } = request;
  if (!isNearServiceShop(playerPos, shopId)) return fail('OUT_OF_SHOP_RANGE');
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return fail('INVALID_OPTION');
  const identity = createCharacterCreationSession({ initial: appearance, isNewSave: false });
  const fields = Object.keys(changes);
  if (fields.some(identity.isLocked)) return fail('FACE_LOCKED_AFTER_CREATION');

  let item, patch;
  if (shopId === BARBER_SHOP.id) {
    item = ALL_BARBER_SERVICES.find(entry => entry.id === itemId);
    if (!item) return fail('UNKNOWN_SERVICE_ITEM');
    if (fields.length) {
      if (fields.some(field => !item.fields.includes(field))) {
        return fail('SERVICE_OPTION_NOT_ALLOWED');
      }
      patch = changes;
    } else if (item.presetAppearance) {
      patch = { ...item.presetAppearance };
    } else {
      return fail('SERVICE_OPTION_NOT_ALLOWED');
    }
  } else {
    item = FASHION_ITEMS.find(entry => entry.id === itemId);
    if (!item) return fail('UNKNOWN_SERVICE_ITEM');
    if (fields.some(field => field !== 'shirtColor' || !Object.hasOwn(item.appearance, field))) {
      return fail('SERVICE_OPTION_NOT_ALLOWED');
    }
    patch = { ...item.appearance, ...changes };
  }

  for (const [field, value] of Object.entries(patch)) {
    if (!Object.hasOwn(CHARACTER_V2_OPTIONS, field)) return fail('UNKNOWN_OPTION');
    const result = identity.setOption(field, value);
    if (!result.ok) return result;
  }
  if (!Number.isSafeInteger(balance) || balance < item.priceYuan) return fail('INSUFFICIENT_FUNDS');
  return {
    ok: true,
    shopId,
    itemId,
    priceYuan: item.priceYuan,
    balance: balance - item.priceYuan,
    appearance: identity.identity,
    ...(item.accessory ? { accessory: item.accessory } : {}),
  };
}

const BARBER_TIER_PROFILES = Object.freeze({
  community: Object.freeze({
    id: 'community',
    name: '社区快剪',
    nameEn: 'Neighborhood Quick Cut',
    priceRangeYuan: Object.freeze({ min: 15, max: 25 }),
    typicalPriceYuan: 20,
    noUpsellNote: '15–25元明码快剪，剪完照镜满意就走，绝不硬推办卡、不捆绑推销。',
    noUpsellNoteEn: 'Honest 15–25 CNY quick cut—check the mirror, pay, and head out with zero hard-sell membership cards.',
  }),
  wuyi: Object.freeze({
    id: 'wuyi',
    name: '五一潮店精剪',
    nameEn: 'Wuyi Trendy Salon Cut',
    priceRangeYuan: Object.freeze({ min: 48, max: 88 }),
    typicalPriceYuan: 68,
    noUpsellNote: '48–88元明码精剪，专注修出好打理的轮廓层次，全程绝不硬推办卡充会员。',
    noUpsellNoteEn: 'Transparent 48–88 CNY precision cut focused on easy-care shape—zero pushy VIP card upsells.',
  }),
});

const DISTRICT_PROFILES = Object.freeze({
  wuyi: Object.freeze({ id: 'wuyi', name: '五一商圈', nameEn: 'Wuyi Square' }),
  xiangjiang: Object.freeze({ id: 'xiangjiang', name: '湘江风光带', nameEn: 'Xiangjiang Riverfront' }),
  yuelu: Object.freeze({ id: 'yuelu', name: '岳麓大学城', nameEn: 'Yuelu Campus Area' }),
  community: Object.freeze({ id: 'community', name: '老城街坊', nameEn: 'Old-Town Neighborhood' }),
});

function normalizeHour(hour, fallback) {
  const value = typeof hour === 'number' && Number.isFinite(hour) ? hour : fallback;
  return ((value % 24) + 24) % 24;
}

function resolveTimeSlot(hour) {
  if (hour >= 6 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 14.5) return 'midday';
  if (hour >= 14.5 && hour < 17.5) return 'afternoon';
  if (hour >= 17.5 && hour < 20) return 'blue-hour';
  return 'night';
}

function normalizeWeather(weather) {
  if (typeof weather !== 'string') return 'clear';
  const raw = weather.trim().toLowerCase();
  if (!raw) return 'clear';
  if (['rain', 'rainy', 'drizzle', 'shower', 'wet', '雨', '小雨', '中雨', '大雨', '雨天'].includes(raw)) return 'rainy';
  if (['hot', 'humid', 'sultry', 'heat', 'summer', '湿热', '炎热', '闷热', '高温'].includes(raw)) return 'hot';
  if (['windy', 'breezy', 'wind', 'river-wind', '江风', '大风', '风大'].includes(raw)) return 'windy';
  if (['overcast', 'cloudy', '阴', '阴天', '多云'].includes(raw)) return 'overcast';
  if (['cool', 'cold', 'chilly', '凉', '微凉', '冷'].includes(raw)) return 'cool';
  return 'clear';
}

function normalizeServiceTier(serviceTier) {
  if (typeof serviceTier !== 'string') return 'community';
  const raw = serviceTier.trim().toLowerCase();
  if (['wuyi', 'salon', 'trendy', 'fine', 'studio', '五一', '五一潮店', '五一精剪', '潮店', '精剪'].includes(raw)) {
    return 'wuyi';
  }
  return 'community';
}

function normalizeDistrict(district) {
  if (typeof district !== 'string') return 'wuyi';
  const raw = district.trim().toLowerCase();
  if (['xiangjiang', 'riverfront', 'waterfront', 'juzizhou', '湘江', '湘江风光带', '橘子洲', '江边', '杜甫江阁'].includes(raw)) {
    return 'xiangjiang';
  }
  if (['yuelu', 'campus', 'university', '岳麓', '岳麓山', '大学城', '河西'].includes(raw)) {
    return 'yuelu';
  }
  if (['community', 'old-town', 'neighborhood', 'chaozong', '社区', '老街', '街坊', '潮宗街'].includes(raw)) {
    return 'community';
  }
  return 'wuyi';
}

function freezeStep(step) {
  return Object.freeze(step);
}

/**
 * Build realistic step-by-step Changsha barbershop experience (community quick cut vs. Wuyi trendy salon).
 * Pure, bilingual (zh/en), NaN/null-safe, 1:1 Changsha pricing (15–25 CNY / 48–88 CNY).
 */
export function buildBarberSessionSteps(options = {}) {
  const safe = options && typeof options === 'object' ? options : {};
  const tierId = normalizeServiceTier(safe.serviceTier);
  const tier = BARBER_TIER_PROFILES[tierId];
  const weather = normalizeWeather(safe.weather);
  const hour = normalizeHour(safe.hour, 15);
  const timeSlot = resolveTimeSlot(hour);

  const isWuyi = tierId === 'wuyi';
  const isRainy = weather === 'rainy';
  const isHot = weather === 'hot' || (weather === 'clear' && (timeSlot === 'midday' || timeSlot === 'afternoon'));
  const isEvening = timeSlot === 'blue-hour' || timeSlot === 'night';

  const seatWeatherNoteZh = isRainy
    ? '进门先递干毛巾拂去肩头雨滴，再垫好干爽颈纸。'
    : isHot
      ? '空调冷风先吹散一身暑气，垫好透气颈纸。'
      : isEvening
        ? '街灯渐亮，坐进理发椅卸下一天奔波。'
        : '窗边日光通透，落座顺手垫好干爽颈纸。';
  const seatWeatherNoteEn = isRainy
    ? 'A dry towel clears the rain from your shoulders before a fresh neck strip goes on.'
    : isHot
      ? 'Cool AC knocks back the Changsha heat while a breathable neck strip is tucked in.'
      : isEvening
        ? 'Streetlights warm up outside as you settle into the chair to unwind.'
        : 'Daylight fills the mirror as a crisp neck strip is tucked cleanly around your collar.';

  const washTempZh = isHot
    ? '先用清爽薄荷洗发水过一遍微凉温水，再用拧干的微凉毛巾敷面去腻，瞬间透亮。'
    : '水温调到贴近体温的温热，冲净灰尘后敷上一条热毛巾轻按脸颊与后颈，浑身松快。';
  const washTempEn = isHot
    ? 'A brisk cool-warm mint rinse cuts through summer humidity, followed by a chilled wrung towel refresh.'
    : 'Body-warm water washes away street dust, followed by a steamed towel pressed gently over face and neck.';

  const steps = isWuyi
    ? [
        freezeStep({
          id: 'seat-cape',
          stage: 'seating',
          title: '落座围布与轮廓沟通',
          titleEn: 'Seating, Cape & Silhouette Chat',
          detail: `${seatWeatherNoteZh}五一潮店发型师先看头型发旋与日常打理习惯，系好轻薄防沾围布，两三句敲定层次与鬓角走向。`,
          detailEn: `${seatWeatherNoteEn} The Wuyi stylist checks your crown growth and daily routine, fastens a light anti-static cape, and aligns on silhouette and sideburns.`,
          durationMin: isRainy ? 5 : 4,
        }),
        freezeStep({
          id: 'wash-towel',
          stage: 'wash',
          title: '躺椅温水洗头与热毛巾舒缓',
          titleEn: 'Warm Shampoo & Steamed Towel Refresh',
          detail: `${washTempZh}躺椅上指腹轻揉太阳穴与后颈，把逛街或加班攒下的紧绷感慢慢揉开。`,
          detailEn: `${washTempEn} Gentle fingertip pressure along the temples and nape melts away the tension from a long day out.`,
          durationMin: 10,
        }),
        freezeStep({
          id: 'precision-cut',
          stage: 'cut',
          title: '分区精剪与层次打薄',
          titleEn: 'Sectioned Precision Cut & Layering',
          detail: '分区夹起顶发，先定后脑勺饱满度，再细修耳后过渡与碎刘海，照镜微调到平时手抓就能自然成型。',
          detailEn: 'Hair is sectioned to build clean crown volume, taper behind the ears, and soften the fringe so it falls into place with a quick hand-tousle.',
          durationMin: 18,
        }),
        freezeStep({
          id: 'blowdry-finish',
          stage: 'finish',
          title: '温冷风吹造型·清爽不推卡',
          titleEn: 'Blow-Dry Styling · Zero Card Upsell',
          detail: `${isRainy ? '吹干前轻抹防毛躁护发精油，冷风压实毛鳞片，' : '温冷风交替吹出自然微蓬发根，'}软毛刷扫净耳后与衣领碎发；明码 48–88 元直接结算，绝不硬推办卡充会员。`,
          detailEn: `${isRainy ? 'A drop of anti-frizz serum and cool-shot finish seal the cuticles; ' : 'Alternating warm and cool air builds effortless root lift; '}stray clippings are brushed clean—transparent 48–88 CNY checkout with zero pushy VIP card pitches.`,
          durationMin: isRainy ? 10 : 8,
        }),
      ]
    : [
        freezeStep({
          id: 'seat-cape',
          stage: 'seating',
          title: '落座围布与干脆定长度',
          titleEn: 'Seating, Cape & Quick Length Check',
          detail: `${seatWeatherNoteZh}街坊快剪师傅利落系紧围布，问清“两边推短点还是留自然、头顶剪几指”，不绕弯子直接开剪。`,
          detailEn: `${seatWeatherNoteEn} The neighborhood barber clips the cape snugly and confirms taper height and top length in two quick questions.`,
          durationMin: isRainy ? 3 : 2,
        }),
        freezeStep({
          id: 'wash-towel',
          stage: 'wash',
          title: '温水过洗与热毛巾敷脸',
          titleEn: 'Warm Rinse & Hot Towel Wipe',
          detail: `${washTempZh}洗头池利落冲净不拖沓，毛巾一擦整张脸都清爽利索。`,
          detailEn: `${washTempEn} A quick, thorough rinse at the basin leaves your scalp light and your face refreshed.`,
          durationMin: 4,
        }),
        freezeStep({
          id: 'precision-cut',
          stage: 'cut',
          title: '推边精修与利落收尾',
          titleEn: 'Crisp Taper & Clean Trim',
          detail: '电推贴合耳际和后颈走线干净，剪刀顺手修匀顶发与碎发，几分钟就把精气神提起来。',
          detailEn: 'Clippers clean up the neckline and temples while shears even out the top—sharp, tidy lines in minutes.',
          durationMin: 6,
        }),
        freezeStep({
          id: 'blowdry-finish',
          stage: 'finish',
          title: '吹干定型与扫净碎发·绝不推卡',
          titleEn: 'Blow-Dry & Brush-Off · No Card Pitch',
          detail: '顺风吹干带出自然蓬度，软毛刷配小吸尘器把颈间碎发清得干干净净；15–25 元爽快买单，全程绝不硬推办卡。',
          detailEn: 'Quick blow-dry for natural lift and a thorough brush-off around the collar—15–25 CNY flat with zero membership card pitches.',
          durationMin: isRainy ? 4 : 3,
        }),
      ];

  const totalDurationMin = steps.reduce((sum, step) => sum + step.durationMin, 0);
  const summary = `${tier.name}（${tier.priceRangeYuan.min}–${tier.priceRangeYuan.max}元，约${totalDurationMin}分钟）：落座围布→温水洗护→精修吹造型，全程清爽不推卡。`;
  const summaryEn = `${tier.nameEn} (${tier.priceRangeYuan.min}–${tier.priceRangeYuan.max} CNY, ~${totalDurationMin} min): cape & chat → warm wash & towel → crisp cut & blow-dry, zero card upsells.`;

  return Object.freeze({
    serviceTier: tier.id,
    tierName: tier.name,
    tierNameEn: tier.nameEn,
    priceRangeYuan: tier.priceRangeYuan,
    typicalPriceYuan: tier.typicalPriceYuan,
    weather,
    hour,
    timeSlot,
    noHardSell: true,
    noUpsellNote: tier.noUpsellNote,
    noUpsellNoteEn: tier.noUpsellNoteEn,
    totalDurationMin,
    summary,
    summaryEn,
    steps: Object.freeze(steps),
  });
}

/**
 * Recommend Changsha seasonal hair care and street outfit notes based on weather, hour, and district.
 * Pure, bilingual (zh/en), NaN/null-safe.
 */
export function recommendSeasonalStyleNote(options = {}) {
  const safe = options && typeof options === 'object' ? options : {};
  const weather = normalizeWeather(safe.weather);
  const hour = normalizeHour(safe.hour, 19);
  const timeSlot = resolveTimeSlot(hour);
  const districtId = normalizeDistrict(safe.district);
  const district = DISTRICT_PROFILES[districtId];

  const isRainy = weather === 'rainy';
  const isWindyRiverEvening = weather === 'windy' || (districtId === 'xiangjiang' && (timeSlot === 'blue-hour' || timeSlot === 'night'));
  const isHumidSummer = weather === 'hot' || (weather === 'clear' && (timeSlot === 'midday' || timeSlot === 'afternoon'));
  const isBlueHour = timeSlot === 'blue-hour';
  const isNight = timeSlot === 'night';
  const isCool = weather === 'cool';

  let climateTag;
  let climateTagEn;
  let hairCareNote;
  let hairCareNoteEn;
  let outfitNote;
  let outfitNoteEn;
  let suggestedHairStyleIds;
  let suggestedItemIds;

  if (isRainy) {
    climateTag = '雨天高湿防毛躁';
    climateTagEn = 'Rainy Humidity · Anti-Frizz';
    hairCareNote = `${district.name}雨天水汽重、头发容易毛躁炸毛，吹八成干时抹两滴轻盈护发精油抚平毛鳞片，刘海用冷风定型防贴额头，避开厚重发蜡。`;
    hairCareNoteEn = `Humid rain around ${district.nameEn} triggers frizz—smooth two drops of lightweight serum through damp hair, lock the fringe with a cool shot, and skip heavy wax.`;
    outfitNote = '外搭机能防风冲锋衣或水洗棉鸭舌帽挡细雨，配多袋工装长裤与低帮帆布鞋，踩水出行利落不黏身。';
    outfitNoteEn = 'Layer a windproof jacket or washed-cotton cap against drizzle, paired with cargo trousers and low-top sneakers for a dry, fuss-free walk.';
    suggestedHairStyleIds = Object.freeze(['trim', 'signature-ponytail-care']);
    suggestedItemIds = Object.freeze(['windproof-jacket', 'canvas-cap', 'cargo-trousers']);
  } else if (isWindyRiverEvening) {
    climateTag = isBlueHour ? '蓝调江风·定型微蓬' : '江风偏大·防乱定型';
    climateTagEn = isBlueHour ? 'Blue-Hour River Breeze · Soft Hold' : 'Breezy Riverfront · Wind-Proof Lift';
    hairCareNote = `${district.name}江风偏大，吹干后建议在发根轻喷定型、保留自然微蓬空气感，风吹散了顺手一拨就能回位，别把头顶压得太死板。`;
    hairCareNoteEn = `Strong breeze along ${district.nameEn}—mist a light flexible hold spray at the roots for airy volume that finger-combs right back after a gust.`;
    outfitNote = '傍晚江风带点凉意，基础纯棉 T 恤外叠穿复古校服风运动外套或防风外套，背上街头斜挎包解放双手沿江散步正舒服。';
    outfitNoteEn = 'Evening river air cools fast—layer a retro campus jacket over a cotton tee and add a crossbody bag to keep hands free along the promenade.';
    suggestedHairStyleIds = Object.freeze(['fresh-layered-crop', 'styled-cut']);
    suggestedItemIds = Object.freeze(['retro-campus-jacket', 'cotton-tee', 'crossbody-bag']);
  } else if (isHumidSummer) {
    climateTag = '长沙湿热夏日·清爽透气';
    climateTagEn = 'Humid Changsha Heat · Breathable & Light';
    hairCareNote = `${district.name}午后湿热易出汗扁塌，建议修短两鬓、顶区留清爽碎盖或扎高马尾透气，少涂油腻定型膏，选哑光轻定型更耐汗。`;
    hairCareNoteEn = `Midday heat in ${district.nameEn} flattens roots fast—keep sides tapered or tie a high ponytail, and stick to a touch of sweat-friendly matte clay.`;
    outfitNote = '穿浅色基础纯棉 T 恤最透风，骑车或步行记得套上冰丝防晒袖套、配宽檐渔夫防晒帽或复古墨镜遮烈日。';
    outfitNoteEn = 'A breathable cotton tee keeps you cool; add ice-silk sun sleeves, a wide-brim bucket hat, or retro sunglasses for harsh afternoon sun.';
    suggestedHairStyleIds = Object.freeze(['fresh-layered-crop', 'campus-high-ponytail']);
    suggestedItemIds = Object.freeze(['cotton-tee', 'ice-silk-sleeves', 'sun-bucket-hat', 'retro-sunglasses']);
  } else if (isBlueHour) {
    climateTag = '蓝调傍晚·松弛微蓬';
    climateTagEn = 'Blue-Hour Evening · Relaxed Texture';
    hairCareNote = `${district.name}蓝调傍晚暑气退散、晚风柔和，头发保持自然微蓬与利落碎发层次即可，轻抓发尾就很显松弛精神。`;
    hairCareNoteEn = `As heat fades into blue hour around ${district.nameEn}, keep hair softly lifted with light finger-tousled texture for an effortless evening look.`;
    outfitNote = '晚风正好，纯棉 T 恤搭复古校服风运动外套或配银色小耳钉、街头斜挎包，逛街喝茶都舒服耐看。';
    outfitNoteEn = 'Mild evening air calls for a cotton tee with a light retro jacket, small silver studs, and a crossbody bag for relaxed street strolling.';
    suggestedHairStyleIds = Object.freeze(['fresh-layered-crop', 'styled-cut']);
    suggestedItemIds = Object.freeze(['cotton-tee', 'retro-campus-jacket', 'silver-studs', 'crossbody-bag']);
  } else if (isCool || isNight) {
    climateTag = isCool ? '微凉天气·暖层叠穿' : '长沙夜风·轻暖利落';
    climateTagEn = isCool ? 'Cool Air · Warm Layering' : 'Changsha Night Breeze · Cozy Layers';
    hairCareNote = `${district.name}夜间微凉干燥，头发顺风吹出蓬松弧度即可，回到家记得洗净定型品让头皮好好透气。`;
    hairCareNoteEn = `Cool night air in ${district.nameEn} holds volume easily—blow-dry for soft lift and rinse out styling product before bed to let your scalp breathe.`;
    outfitNote = '夜风渐起，重磅连帽卫衣或机能防风外套配多袋工装长裤与帆布鞋，吃宵夜散步都暖和自在。';
    outfitNoteEn = 'Throw on a heavyweight hoodie or windproof jacket with cargo trousers and canvas sneakers—warm and easy for late-night walks.';
    suggestedHairStyleIds = Object.freeze(['styled-cut', 'signature-ponytail-care']);
    suggestedItemIds = Object.freeze(['heavyweight-hoodie', 'cargo-trousers', 'canvas-sneakers']);
  } else {
    climateTag = '晴朗晨间·轻盈利落';
    climateTagEn = 'Crisp Morning · Clean & Easy';
    hairCareNote = `${district.name}晨间干爽宜人，清水微打湿刘海后顺风吹两分钟就有自然蓬度，清爽好打理。`;
    hairCareNoteEn = `Dry morning air in ${district.nameEn} makes styling effortless—lightly mist the fringe and blow-dry for two minutes for natural lift.`;
    outfitNote = '基础纯棉 T 恤配多袋工装长裤与低帮帆布鞋，加一顶水洗棉鸭舌帽出门吃粉逛街都利落。';
    outfitNoteEn = 'Pair a cotton tee with cargo trousers, low-top canvas sneakers, and a washed-cotton cap for an easy morning out.';
    suggestedHairStyleIds = Object.freeze(['trim', 'fresh-layered-crop']);
    suggestedItemIds = Object.freeze(['cotton-tee', 'cargo-trousers', 'canvas-sneakers', 'canvas-cap']);
  }

  const summary = `【${district.name}·${climateTag}】${hairCareNote} ${outfitNote}`;
  const summaryEn = `[${district.nameEn} · ${climateTagEn}] ${hairCareNoteEn} ${outfitNoteEn}`;

  return Object.freeze({
    weather,
    hour,
    timeSlot,
    district: district.id,
    districtName: district.name,
    districtNameEn: district.nameEn,
    climateTag,
    climateTagEn,
    hairCareNote,
    hairCareNoteEn,
    outfitNote,
    outfitNoteEn,
    suggestedHairStyleIds,
    suggestedItemIds,
    summary,
    summaryEn,
  });
}
