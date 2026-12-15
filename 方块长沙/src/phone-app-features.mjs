import { getPhoneModel } from './phone-catalog.mjs';
import { PHONE_APPS } from './smartphone-os.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { RENTAL_SHOPS, requiresRentalShop, dealershipSupportsVehicle } from './rental-shop.mjs';

export function compareVehicles(kindA, kindB) {
  function describe(kind) {
    const model = vehicleSpec(kind === 'blue-taxi' ? 'changsha-taxi' : kind);
    if (!model) return null;
    const shop = requiresRentalShop(model.id)
      ? RENTAL_SHOPS.find(entry => dealershipSupportsVehicle(entry, model.id))
      : null;
    return {
      kind: model.id, name: model.name,
      priceYuan: model.price, dayRentYuan: model.dayRentalPrice,
      topSpeedKmh: model.topSpeedKmh, powertrain: model.powertrain,
      seats: 1 + model.rideFeel.passengerCapacity, cargoSlots: model.cargoSlots,
      cargoWeightKg: model.cargoWeightKg,
      driveFeel: {
        accelerationMps2: model.dynamics.accel, brakeMps2: model.dynamics.brake,
        steeringModel: model.dynamics.steeringModel, turningRadiusMeters: model.dimensions.turningRadius,
        ...model.driveFeel,
      },
      rideFeel: { ...model.rideFeel, suspensionComfort: model.driveFeel.suspensionComfort,
        cabinIsolation: model.driveFeel.cabinIsolation },
      shopId: shop?.id ?? null, shopName: shop?.name ?? null,
    };
  }
  const a = describe(kindA), b = describe(kindB);
  if (!a || !b) return { ok: false, code: 'UNKNOWN_VEHICLE' };
  // Signed difference is always A minus B. Price and turning radius favor lower values.
  const compare = (aValue, bValue, lowerIsBetter = false) => {
    const delta = Number((aValue - bValue).toFixed(8));
    return { a: aValue, b: bValue, delta,
      winner: delta === 0 ? 'tie' : (lowerIsBetter ? delta < 0 : delta > 0) ? 'a' : 'b' };
  };
  const metrics = {};
  for (const key of ['priceYuan', 'dayRentYuan', 'topSpeedKmh', 'seats', 'cargoSlots', 'cargoWeightKg']) {
    metrics[key] = compare(a[key], b[key], key.endsWith('Yuan'));
  }
  for (const key of ['accelerationMps2', 'brakeMps2', 'turningRadiusMeters']) {
    metrics[key] = compare(a.driveFeel[key], b.driveFeel[key], key === 'turningRadiusMeters');
  }
  for (const key of ['suspensionComfort', 'cabinIsolation', 'passengerComfort']) {
    metrics[key] = compare(a.rideFeel[key], b.rideFeel[key]);
  }
  return { ok: true, a, b, metrics };
}

const cameraLabels = Object.freeze({
  natural: '自然直出',
  'retro-pixel': '复古像素',
  'changsha-film': '长沙胶片',
  'xiangjiang-night': '湘江夜景',
  'telephoto-crisp': '潜望长焦',
});

export function getAvailableCameraFilters(phoneId) {
  const phone = getPhoneModel(phoneId);
  const ids = ['natural'];
  if (phone?.axis === 'compact') ids.push('retro-pixel');
  if (phone?.cameraFilters.includes('film')) ids.push('changsha-film');
  if (phone?.cameraFilters.includes('night')) ids.push('xiangjiang-night');
  if (phone?.periscopeTelephoto) ids.push('telephoto-crisp');
  return ids;
}

export function cameraFilterLabel(id) {
  return Object.hasOwn(cameraLabels, id) ? cameraLabels[id] : cameraLabels.natural;
}

const pixelPalette = [
  [22, 24, 48], [55, 37, 68], [91, 53, 82], [147, 74, 95], [204, 108, 106],
  [243, 166, 122], [252, 220, 156], [255, 245, 218], [34, 52, 76], [34, 90, 102],
  [53, 137, 115], [122, 179, 135], [54, 78, 128], [88, 125, 177], [151, 177, 192],
];

function quantizeBlocks(data, width, height) {
  const block = Math.max(2, Math.round(Math.min(width, height) / 160));
  for (let top = 0; top < height; top += block) {
    for (let left = 0; left < width; left += block) {
      const bottom = Math.min(height, top + block), right = Math.min(width, left + block);
      let r = 0, g = 0, b = 0, weight = 0;
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const i = (y * width + x) * 4, alpha = data[i + 3];
          r += data[i] * alpha; g += data[i + 1] * alpha; b += data[i + 2] * alpha; weight += alpha;
        }
      }
      if (!weight) continue;
      r /= weight; g /= weight; b /= weight;
      let match, best = Infinity;
      for (const color of pixelPalette) {
        const distance = (r - color[0]) ** 2 + 1.3 * (g - color[1]) ** 2 + (b - color[2]) ** 2;
        if (distance < best) { best = distance; match = color; }
      }
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) data.set(match, (y * width + x) * 4);
      }
    }
  }
}

const luma = (r, g, b) => .2126 * r + .7152 * g + .0722 * b;

// Mutate RGB in place so the same ImageData can go straight back into Canvas 2D.
export function applyCameraFilterToImageData(imageData, filterId) {
  if (filterId === 'natural' || !Object.hasOwn(cameraLabels, filterId)) return imageData;
  const { data, width, height } = imageData;
  if (!(data instanceof Uint8ClampedArray) || !Number.isSafeInteger(width) || width < 1 ||
      !Number.isSafeInteger(height) || height < 1 || data.length !== width * height * 4) {
    throw new TypeError('Expected RGBA ImageData');
  }
  if (filterId === 'retro-pixel') {
    quantizeBlocks(data, width, height);
    return imageData;
  }
  const original = filterId === 'telephoto-crisp' ? data.slice() : data;
  const luminanceAt = index => luma(original[index], original[index + 1], original[index + 2]);
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      const r = original[i], g = original[i + 1], b = original[i + 2], light = luma(r, g, b);
      if (filterId === 'changsha-film') {
        const radius = ((x + .5) * 2 / width - 1) ** 2 + ((y + .5) * 2 / height - 1) ** 2;
        const vignette = 1 - .19 * Math.min(1, Math.max(0, (radius - .20) / 1.25));
        const grain = ((Math.imul(i / 4 + 1, 2654435761) >>> 23) / 511 - .5) * 13;
        data[i] = (light + .86 * (r - light) + 10 + grain) * vignette;
        data[i + 1] = (light + .86 * (g - light) + 4 + grain) * vignette;
        data[i + 2] = (light + .80 * (b - light) - 7 + grain) * vignette;
      } else if (filterId === 'xiangjiang-night') {
        const shadow = 1 - light / 255;
        const lift = 48 * shadow * (light / 255 + .22);
        data[i] = r + lift + .19 * (r - light) + 8 * (1 - shadow);
        data[i + 1] = g + lift + .11 * (g - light);
        data[i + 2] = b + lift + .24 * (b - light) + 15 * shadow;
      } else {
        const row = width * 4;
        const lightAround = (luminanceAt(x ? i - 4 : i) + luminanceAt(x + 1 < width ? i + 4 : i) +
          luminanceAt(y ? i - row : i) + luminanceAt(y + 1 < height ? i + row : i)) / 4;
        const edge = .55 * (light - lightAround);
        data[i] = r + edge;
        data[i + 1] = g + edge;
        data[i + 2] = b + edge;
      }
    }
  }
  return imageData;
}

export function resolveSplitViewState(phoneId, osState = {}) {
  if (!getPhoneModel(phoneId)?.supportsSplitView) return { ok: false, code: 'SPLIT_VIEW_UNSUPPORTED' };
  if (!osState.unfolded) return { ok: true, unfolded: false, splitView: null };
  const split = osState.splitView;
  const valid = split && split.primaryAppId !== split.secondaryAppId &&
    Object.hasOwn(PHONE_APPS, split.primaryAppId) && Object.hasOwn(PHONE_APPS, split.secondaryAppId);
  return { ok: true, unfolded: true, splitView: valid ? { ...split } : null };
}
