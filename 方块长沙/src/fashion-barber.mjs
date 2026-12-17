import streetLife from '../data/street-life.json' with { type: 'json' };
import { CHARACTER_V2_OPTIONS, createCharacterCreationSession } from './character-creator-v2.mjs';

function serviceShop(id, name, anchorId, radiusMeters) {
  const { x, z, district } = streetLife.spots.find(spot => spot.id === anchorId);
  return Object.freeze({ id, name, anchorId, district, x, z, radiusMeters, estimated: true });
}

export const BARBER_SHOP = serviceShop('xingcheng-barber', '星城理发铺', 'taiping-noodles', 7);
export const FASHION_SHOP = serviceShop('wuyi-fashion', '五一潮服馆', 'wuyi-tea', 8);
export const SERVICE_SHOPS = Object.freeze([BARBER_SHOP, FASHION_SHOP]);

function haircut(id, name, priceYuan, fields) {
  return Object.freeze({ id, name, priceYuan, fields: Object.freeze(fields) });
}

export const BARBER_SERVICES = Object.freeze([
  haircut('trim', '清爽修剪', 38, ['hairStyle']),
  haircut('styled-cut', '精致造型剪', 68, ['hairStyle']),
  haircut('dye', '潮流染发', 168, ['hairColor']),
  haircut('perm-and-dye', '造型烫染套餐', 228, ['hairStyle', 'hairColor']),
]);

function garment(id, name, priceYuan, appearance) {
  return Object.freeze({ id, name, priceYuan, appearance: Object.freeze(appearance) });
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
]);

export function isNearServiceShop(playerPos, shopId) {
  const shop = SERVICE_SHOPS.find(entry => entry.id === shopId);
  return Boolean(shop && Number.isFinite(playerPos?.x) && Number.isFinite(playerPos?.z) &&
    Math.hypot(playerPos.x - shop.x, playerPos.z - shop.z) <= shop.radiusMeters);
}

const fail = code => ({ ok: false, code });

// Returns a transaction calculation; the store should read balance and identity
// and apply the entire result within its write transaction.
export function quoteServiceTransaction({ shopId, itemId, playerPos, balance, appearance, changes = {} } = {}) {
  if (!isNearServiceShop(playerPos, shopId)) return fail('OUT_OF_SHOP_RANGE');
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return fail('INVALID_OPTION');
  const identity = createCharacterCreationSession({ initial: appearance, isNewSave: false });
  const fields = Object.keys(changes);
  if (fields.some(identity.isLocked)) return fail('FACE_LOCKED_AFTER_CREATION');

  let item, patch;
  if (shopId === BARBER_SHOP.id) {
    item = BARBER_SERVICES.find(entry => entry.id === itemId);
    if (!item) return fail('UNKNOWN_SERVICE_ITEM');
    if (!fields.length || fields.some(field => !item.fields.includes(field))) {
      return fail('SERVICE_OPTION_NOT_ALLOWED');
    }
    patch = changes;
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
  return { ok: true, shopId, itemId, priceYuan: item.priceYuan,
    balance: balance - item.priceYuan, appearance: identity.identity };
}
