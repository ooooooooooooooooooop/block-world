// CSS owns the font stack; DOM, maps and rasterized signs read the same definition.
export function fontStack(doc=globalThis.document) {
  if (!doc?.documentElement) return 'sans-serif';
  const stack=doc.defaultView.getComputedStyle(doc.documentElement).getPropertyValue('--ui-font').trim();
  if (!stack) throw new Error('Missing shared --ui-font definition');
  return stack;
}
export function canvasFont(size,weight=400,doc=globalThis.document,family) {
  if (!Number.isFinite(size)||size<=0) throw new RangeError('Text size must be positive');
  return `${weight} ${size}px ${family ?? fontStack(doc)}`;
}
export async function loadCityFonts(doc=globalThis.document) {
  const family=fontStack(doc).split(',')[0].trim().replace(/^["']|["']$/g,'');
  await Promise.all([...doc.fonts].filter(font=>font.family.replace(/^["']|["']$/g,'')===family).map(font=>font.load()));
  await doc.fonts.ready;
}
export function drawFittedText(context,text,{width,height,x=0,y=0,padding=.12,weight=600,color='#fff1cb',maxHeight=.62,family=fontStack(context.canvas.ownerDocument)}={}) {
  let size=height*maxHeight;
  context.font=canvasFont(size,weight,context.canvas.ownerDocument,family);
  const available=Math.max(0,width-2*height*padding);
  const fit=Math.min(1,available/Math.max(1,context.measureText(String(text)).width));
  if(fit<1){size*=fit;context.font=canvasFont(size,weight,context.canvas.ownerDocument,family);}
  context.fillStyle=color;context.textAlign='center';context.textBaseline='middle';
  context.fillText(String(text),x+width/2,y+height*.52);
  return {font:context.font,size};
}
