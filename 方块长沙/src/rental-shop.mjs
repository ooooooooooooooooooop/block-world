import streetLife from '../data/street-life.json' with { type: 'json' };
import { vehicleSpec } from './vehicle-contract.mjs';

function rentalShop(id, name, anchorId, supportedCategories) {
  const anchor = streetLife.spots.find(spot => spot.id === anchorId);
  return Object.freeze({
    id, name, anchorId, district: anchor.district, x: anchor.x, z: anchor.z,
    estimated: true, radiusMeters: 18, supportedCategories: Object.freeze(supportedCategories),
  });
}

// Fictional shop interactions placed at the authored district anchors in world metres.
export const RENTAL_SHOPS = Object.freeze([
  rentalShop('wuyi-rental', '五一广场车行', 'wuyi-dock', ['car', 'trike-van']),
  rentalShop('xiangjiang-rental', '湘江风光带名车馆', 'xiangjiang-promenade-dock', ['luxury']),
  rentalShop('taiping-rental', '太平老城机车店', 'taiping-dock', ['moped', 'motorcycle']),
]);

const LUXURY_MODELS = new Set(['sport-coupe', 'urban-suv', 'luxury-sedan', 'luxury-suv', 'hardcore-g', 'supercar']);

function rentalCategory(vehicleId) {
  if (vehicleId === 'shared-bike') return 'bicycle';
  if (vehicleId === 'shared-ebike') return 'ebike';
  if (vehicleId === 'shared-car') return 'car';
  const model = vehicleSpec(vehicleId);
  if (LUXURY_MODELS.has(model?.id)) return 'luxury';
  return model?.category ?? null;
}

export function requiresRentalShop(vehicleId) {
  const category = rentalCategory(vehicleId);
  return RENTAL_SHOPS.some(shop => shop.supportedCategories.includes(category));
}

function distanceTo(pos, shop) {
  return Math.hypot(pos.x - shop.x, pos.z - shop.z);
}

export function findNearestRentalShop(pos, category) {
  if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.z)) return null;
  let nearestShop = null;
  let nearestDistance = Infinity;
  for (const shop of RENTAL_SHOPS) {
    if (category !== undefined && !shop.supportedCategories.includes(category)) continue;
    const distance = distanceTo(pos, shop);
    if (distance < nearestDistance) {
      nearestShop = shop;
      nearestDistance = distance;
    }
  }
  return nearestShop;
}

export function canRentAtPosition(vehicleId, pos) {
  const category = rentalCategory(vehicleId);
  if (category === null) return { ok: false, code: 'UNKNOWN_VEHICLE' };
  if (!requiresRentalShop(vehicleId)) return { ok: true, shop: null };
  const nearestShop = findNearestRentalShop(pos, category);
  if (nearestShop && distanceTo(pos, nearestShop) <= nearestShop.radiusMeters) {
    return { ok: true, shop: nearestShop };
  }
  return { ok: false, code: 'RENTAL_SHOP_REQUIRED', nearestShop };
}

export function dealershipSupportsVehicle(shop, vehicleId, layout) {
  const category = rentalCategory(vehicleId);
  if (category === null) return false;
  if (shop.supportedCategories.includes(category)) return true;
  if (category === 'luxury') return false;
  return !requiresRentalShop(vehicleId) || Boolean(layout?.slots.some(slot => slot.kind === vehicleId));
}

export function findDealershipAtPosition(vehicleId, pos, layouts, isOnShopLevel) {
  if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y) || !Number.isFinite(pos?.z)) return null;
  let nearest = null;
  let distance = Infinity;
  for (const shop of RENTAL_SHOPS) {
    const metres = distanceTo(pos, shop);
    if (metres > shop.radiusMeters || metres >= distance) continue;
    if (vehicleId !== undefined && !dealershipSupportsVehicle(shop, vehicleId, layouts[shop.id])) continue;
    if (!isOnShopLevel(shop, layouts[shop.id])) continue;
    nearest = shop;
    distance = metres;
  }
  return nearest;
}
