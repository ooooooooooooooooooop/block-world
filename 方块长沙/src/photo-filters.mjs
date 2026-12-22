export const DEFAULT_PHOTO_FILTER = 'none';
export const PHOTO_FILTERS = Object.freeze([
  {id:DEFAULT_PHOTO_FILTER, label:'原色', tone:'none', vignette:0},
  {id:'changsha-film', label:'长沙胶片', tone:'contrast(1.08) saturate(0.88) sepia(0.15)', vignette:0.13},
  {id:'xiangjiang-cool', label:'湘江清冷', tone:'contrast(1.03) saturate(0.86) hue-rotate(12deg)', vignette:0.10},
  {id:'misty-vintage', label:'烟雨旧照', tone:'brightness(1.06) contrast(0.88) saturate(0.74) sepia(0.21)', vignette:0.09},
  {id:'night-neon', label:'暖金夜市', tone:'brightness(1.05) contrast(1.10) saturate(1.13) sepia(0.12)', vignette:0.12},
].map(preset=>Object.freeze(preset)));

function pixelRecipe(red,green,blue,lift) {
  return (ctx,w,h)=>{
    const pixels=ctx.getImageData(0,0,w,h);
    const data=pixels.data;
    for(let i=0;i<data.length;i+=4) {
      const luma=.2126*data[i]+.7152*data[i+1]+.0722*data[i+2];
      const shadow=1-luma/255;
      data[i]=data[i]*red+lift[0]*shadow;
      data[i+1]=data[i+1]*green+lift[1]*shadow;
      data[i+2]=data[i+2]*blue+lift[2]*shadow;
    }
    ctx.putImageData(pixels,0,0);
  };
}

export const UNLOCKABLE_PHOTO_FILTERS=Object.freeze([
  {id:'xiangjiang-film',label:'湘江胶片',labelEn:'Xiangjiang Film',apply:pixelRecipe(.99,.98,.91,[8,16,22])},
  {id:'wuyi-neon',label:'五一霓虹',labelEn:'Wuyi Neon',apply:pixelRecipe(1.18,.90,1.16,[12,-6,19])},
  {id:'old-street-tea',label:'老街暖茶',labelEn:'Old Street Tea',apply:pixelRecipe(1.12,.99,.81,[18,10,4])},
].map(Object.freeze));

export function getAvailablePhotoFilters(unlockedIds=[]) {
  const ids=new Set(unlockedIds);
  return [...PHOTO_FILTERS,...UNLOCKABLE_PHOTO_FILTERS.filter(p=>ids.has(p.id))];
}

export function normalizePhotoFilter(value) {
  return PHOTO_FILTERS.find(preset=>preset.id===value)?.id ??
    UNLOCKABLE_PHOTO_FILTERS.find(preset=>preset.id===value)?.id ?? DEFAULT_PHOTO_FILTER;
}

const filterSupport = new WeakMap();
function supportsCanvasFilter(doc) {
  if (!filterSupport.has(doc)) {
    let supported = false;
    try {
      const probe = doc.createElement('canvas');
      probe.width = probe.height = 1;
      const context = probe.getContext('2d', { willReadFrequently: true });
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
  const extra=UNLOCKABLE_PHOTO_FILTERS.find(p=>p.id===filter);
  if(extra) {
    const copy=source.ownerDocument.createElement('canvas');
    copy.width=source.width;
    copy.height=source.height;
    const ctx=copy.getContext('2d', { willReadFrequently: true });
    if(!ctx) return source;
    ctx.drawImage(source,0,0);
    extra.apply(ctx,copy.width,copy.height);
    return copy;
  }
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

// Mutates the supplied context. The original five presets share the export pipeline.
export function applyPhotoFilterById(ctx,w,h,filterId) {
  if (!(w>0 && h>0)) return;
  const extra=UNLOCKABLE_PHOTO_FILTERS.find(p=>p.id===filterId);
  if(extra) return extra.apply(ctx,w,h);
  const result=applyPhotoFilter(ctx.canvas,filterId);
  if(result!==ctx.canvas) {
    ctx.save();
    ctx.globalCompositeOperation='copy';
    ctx.drawImage(result,0,0,w,h,0,0,w,h);
    ctx.restore();
  }
}
