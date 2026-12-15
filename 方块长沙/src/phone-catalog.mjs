export const STARTER_PHONE_ID = 'starter-basic';

function model(id, name, price, axis, frameStyle, screenShape, {
  cameraFilters = ['original'],
  supportsSplitView = false,
  wallpapers,
  ...features
}) {
  return Object.freeze({
    id, name, price, axis, frameStyle, screenShape, supportsSplitView,
    cameraFilters: Object.freeze(cameraFilters),
    wallpapers: Object.freeze(wallpapers),
    ...features,
  });
}

// Catalog prices are in Changsha coins at ¥1 per coin.
export const PHONE_CATALOG = Object.freeze({
  [STARTER_PHONE_ID]: model(STARTER_PHONE_ID, '星城 Basic', 0, 'starter', 'plain', 'flat', {
    wallpapers: ['xiang-river'],
  }),
  'pixel-mini': model('pixel-mini', '像素 Mini', 1999, 'compact', 'pixel', 'compact-flat', {
    wallpapers: ['pixel-skyline', 'pixel-night-market'],
    oneHanded: true,
  }),
  'outdoor-rugged': model('outdoor-rugged', '山河 Rugged', 2699, 'rugged', 'rubber-bumper', 'reinforced-flat', {
    wallpapers: ['riverbank-contours', 'yuelu-trail'],
    waterResistant: true,
    weakSignalBoost: 1,
  }),
  'photo-ultra': model('photo-ultra', '光屿 Ultra', 5999, 'camera', 'camera-ring', 'flat', {
    wallpapers: ['night-bridge', 'film-river'],
    cameraFilters: ['original', 'film', 'night'],
    largeSensor: true,
    periscopeTelephoto: true,
  }),
  'sleek-titanium': model('sleek-titanium', '素界 Titanium', 7999, 'minimal', 'titanium-thin', 'pill-cutout', {
    wallpapers: ['brushed-titanium', 'monochrome'],
    statusBarStyle: 'dynamic-pill',
  }),
  'fold-pro': model('fold-pro', '开合 Fold Pro', 9999, 'foldable', 'book-fold', 'dual-screen', {
    wallpapers: ['xiang-river-panorama', 'changsha-grid'],
    supportsSplitView: true,
  }),
});

export function getPhoneModel(id) {
  return Object.hasOwn(PHONE_CATALOG, id) ? PHONE_CATALOG[id] : undefined;
}
