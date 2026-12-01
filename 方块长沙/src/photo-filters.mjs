export const DEFAULT_PHOTO_FILTER = 'none';
export const PHOTO_FILTERS = Object.freeze([
  {id:DEFAULT_PHOTO_FILTER, label:'原色', tone:'none', vignette:0},
  {id:'changsha-film', label:'长沙胶片', tone:'contrast(1.08) saturate(0.88) sepia(0.15)', vignette:0.13},
  {id:'xiangjiang-cool', label:'湘江清冷', tone:'contrast(1.03) saturate(0.86) hue-rotate(12deg)', vignette:0.10},
  {id:'misty-vintage', label:'烟雨旧照', tone:'brightness(1.06) contrast(0.88) saturate(0.74) sepia(0.21)', vignette:0.09},
  {id:'night-neon', label:'暖金夜市', tone:'brightness(1.05) contrast(1.10) saturate(1.13) sepia(0.12)', vignette:0.12},
].map(preset=>Object.freeze(preset)));

export function normalizePhotoFilter(value) {
  return PHOTO_FILTERS.find(preset=>preset.id===value)?.id ?? DEFAULT_PHOTO_FILTER;
}

const filterSupport = new WeakMap();
function supportsCanvasFilter(doc) {
  if (!filterSupport.has(doc)) {
    let supported = false;
    try {
      const probe = doc.createElement('canvas');
      probe.width = probe.height = 1;
      const context = probe.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, 1, 1);
      context.filter = 'brightness(0)';
      context.drawImage(probe, 0, 0);
      const [red,,,alpha] = context.getImageData(0, 0, 1, 1).data;
      supported = red === 0 && alpha === 255;
    } catch {
      // Some engines expose the property without implementing the effect.
    }
    filterSupport.set(doc, supported);
  }
  return filterSupport.get(doc);
}

export function applyPhotoFilter(source, filter) {
  const preset = PHOTO_FILTERS.find(item=>item.id===filter);
  if (!preset?.vignette || !supportsCanvasFilter(source.ownerDocument)) return source;

  const result = source.ownerDocument.createElement('canvas');
  const {width, height} = source;
  result.width = width;
  result.height = height;
  const context = result.getContext('2d');
  if (!context) return source;
  context.filter = preset.tone;
  context.drawImage(source, 0, 0);
  context.filter = 'none';
  const x = width / 2, y = height / 2, radius = Math.hypot(x, y);
  const gradient = context.createRadialGradient(x, y, radius * .55, x, y, radius);
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, `rgba(0,0,0,${preset.vignette})`);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  return result;
}
