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
