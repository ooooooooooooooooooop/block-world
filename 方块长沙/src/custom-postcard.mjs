import { getLocale, t } from './i18n.mjs';
import {canvasFont,drawFittedText} from './typography.mjs';
import {ALBUM_TIMES,ALBUM_WEATHERS,isVisibleLandmark,stampReceipts} from './photo-album.mjs';
import {PHOTO_LOOKOUTS} from './city-experience.mjs';

const dateFormat = locale => new Intl.DateTimeFormat(locale, {
  timeZone:'Asia/Shanghai', year:'numeric', month:'2-digit', day:'2-digit',
});
const cleanText = value=>typeof value==='string' ? value.trim() : '';

export function getPostcardText(meta={}) {
  const binding = meta.placeBinding;
  const source = binding?.source;
  const hasSource = typeof source==='object' && source
    ? Object.values(source).some(Boolean) : Boolean(cleanText(source));
  const ownedPlace = hasSource && cleanText(binding?.objectId) && cleanText(binding?.name);
  let subject;
  for (const candidate of Array.isArray(meta.visibleSubjects) ? meta.visibleSubjects : []) {
    if (isVisibleLandmark(candidate) && (!subject || candidate.visibleSamples > subject.visibleSamples)) subject = candidate;
  }
  const date = typeof meta.createdAt==='string' && meta.createdAt.trim() ? new Date(meta.createdAt) : null;
  return {
    location: t(ownedPlace || cleanText(subject?.name)),
    locationLabel: ownedPlace ? t('拍摄地') : subject ? t('画面主体') : '',
    caption: cleanText(meta.albumCaption),
    timeLabel: Object.hasOwn(ALBUM_TIMES,meta.time) ? t(ALBUM_TIMES[meta.time]) : '',
    weatherLabel: Object.hasOwn(ALBUM_WEATHERS,meta.weather) ? t(ALBUM_WEATHERS[meta.weather]) : '',
    dateLabel: date && Number.isFinite(date.getTime()) ? dateFormat(getLocale()).format(date) : '',
  };
}

export function postcardFilename(meta={}) {
  const safe = value=>value.replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').replace(/^[.\s-]+|[.\s-]+$/g,'');
  const location = safe(getPostcardText(meta).location).slice(0,64) || t('长沙街头');
  const id = safe(cleanText(meta.id)).slice(0,8) || 'photo';
  return getLocale()==='en'?`Block-Changsha-postcard-${location}-${id}.png`:`方块长沙-明信片-${location}-${id}.png`;
}

function drawPhoto(context,image,width,height,box) {
  const cover = Math.max(box.width/width,box.height/height);
  const cropWidth = box.width/cover, cropHeight = box.height/cover;
  context.fillStyle = '#e9dfcb';
  context.fillRect(box.x,box.y,box.width,box.height);
  if (cropWidth >= .96*width && cropHeight >= .96*height) {
    context.drawImage(image,(width-cropWidth)/2,(height-cropHeight)/2,cropWidth,cropHeight,box.x,box.y,box.width,box.height);
    return;
  }
  const contain = Math.min(box.width/width,box.height/height);
  const w = width*contain, h = height*contain;
  context.drawImage(image,box.x+(box.width-w)/2,box.y+(box.height-h)/2,w,h);
}

function drawText(context,text,x,y,width,height,options={}) {
  if (!text) return;
  context.save();
  context.translate(x,y);
  drawFittedText(context,text,{width,height,color:'#493729',...options});
  context.restore();
}

function wrapCaption(context,caption,width,size) {
  context.font = canvasFont(size,400,context.canvas.ownerDocument);
  const lines = [];
  for (const paragraph of caption.split(/\r?\n/)) {
    let line = '';
    for (const character of paragraph) {
      if (line && context.measureText(line+character).width > width) {
        lines.push(line);
        line = '';
      }
      line += character;
    }
    lines.push(line);
  }
  return lines;
}

function drawSeal(context) {
  context.save();
  context.translate(1440,900);
  context.fillStyle = '#a33629';
  context.fillRect(0,0,104,104);
  context.strokeStyle = '#f4eee0';
  context.lineWidth = 2;
  context.strokeRect(6,6,92,92);
  drawText(context,'方块',8,8,88,44,{color:'#f4eee0',maxHeight:.83});
  drawText(context,'长沙',8,52,88,44,{color:'#f4eee0',maxHeight:.83});
  context.restore();
}

export function prepareBatchPostcard(photo) {
  const text = getPostcardText(photo);
  const location = text.location || t(cleanText(photo.place)) || t('长沙街头');
  const stamps = new Set(stampReceipts(photo).map(receipt=>receipt.id));
  return {
    photo, name:postcardFilename(photo),
    layout:{...text, location, title:t('方块长沙明信片'),
      stamp:t('长沙留影'),
      earned:PHOTO_LOOKOUTS.filter(goal=>stamps.has(goal.id)).map(goal=>t(goal.stamp)).join(' · ')},
  };
}

function drawBatchPostcard(context, image, width, height, text) {
  const w = context.canvas.width, h = context.canvas.height;
  const unit = Math.min(w,h) / 100;
  context.save();
  context.scale(unit,unit);
  context.fillStyle = '#f4eee0';
  const W = w / unit, H = h / unit;
  context.fillRect(0,0,W,H);
  drawText(context,text.title,4,2,W-8,7);
  drawPhoto(context,image,width,height,{x:4,y:11,width:W-8,height:H-46});
  const y = H-33, column = W-33;
  drawText(context,[text.locationLabel,text.location].filter(Boolean).join(' · '),4,y,column,7);
  drawText(context,[text.dateLabel,text.timeLabel,text.weatherLabel].filter(Boolean).join(' · '),
    4,y+7,column,5,{weight:400});
  if (text.caption) {
    const lines = wrapCaption(context,text.caption,column,3.1);
    const lineHeight = Math.min(4,15/lines.length);
    lines.forEach((line,index)=>drawText(context,line,4,y+12+index*lineHeight,column,lineHeight,{weight:400}));
  }
  context.fillStyle = '#a33629';
  context.fillRect(W-25,y+2,21,15);
  drawText(context,text.stamp,W-24,y+3,19,13,{color:'#fff5df'});
  drawText(context,text.earned,4,H-6,W-8,4,{color:'#a33629'});
  context.restore();
}

export const POSTCARD_FRAMES=Object.freeze([
  {id:'classic',label:'经典',labelEn:'Classic'},
  {id:'retro-stamp',label:'手账邮戳框',labelEn:'Travel Postmark'},
  {id:'neon-night',label:'五一夜色框',labelEn:'Wuyi After Dark'},
  {id:'story-commemorative',label:'老城烟火纪念框',labelEn:'Old Town Keepsake'},
  {id:'street-life-photographer',label:'街巷人间框',labelEn:'Faces of the Street'},
  {id:'changsha-light-collector',label:'长沙光影收藏家',labelEn:'Changsha Light Collector'},
].map(Object.freeze));

function decoratePostcard(ctx,style,badge,chapter) {
  const w=ctx.canvas.width,h=ctx.canvas.height,u=Math.min(w,h)/1060;
  const frame=POSTCARD_FRAMES.find(f=>f.id===style)?.id;
  const stars=typeof badge==='number' ? badge : badge?.stars;
  const title=cleanText(chapter);
  if (!frame || frame==='classic') return;
  ctx.save();
  const rim=(inset,color,line)=>{
    ctx.strokeStyle=color;
    ctx.lineWidth=line*u;
    ctx.strokeRect(inset*u,inset*u,w-2*inset*u,h-2*inset*u);
  };
  let ink='#963e30';
  if(frame==='retro-stamp') {
    rim(12,'#866447',3);
    ctx.setLineDash([12*u,8*u]);
    rim(22,'#a85841',4);
    ctx.setLineDash([]);
  } else if(frame==='neon-night') {
    ink='#562463';
    rim(15,'#30253d',20);
    rim(10,'#61e3df',3);
    rim(20,'#f480b4',4);
  } else if(frame==='story-commemorative') {
    rim(12,'#ad813d',4);
    rim(23,ink,2);
    ctx.fillStyle=ink;
    for(const x of [15*u,w-32*u]) for(const y of [15*u,h-32*u]) ctx.fillRect(x,y,17*u,17*u);
  } else if(frame==='street-life-photographer') {
    ink='#3b6254';
    rim(14,ink,5);
    rim(22,'#a9ad73',2);
  } else if(frame==='changsha-light-collector') {
    ink='#39365a';
    rim(14,ink,8);
    rim(24,'#c29a5c',3);
  }
  if(Number.isFinite(stars) && stars>=1) {
    ctx.fillStyle=ink;
    ctx.fillRect(w-250*u,28*u,190*u,24*u);
    drawText(ctx,'★'.repeat(Math.min(5,Math.floor(stars))),w-248*u,28*u,186*u,24*u,{color:'#fff1cf'});
  }
  drawText(ctx,title,58*u,28*u,w-340*u,24*u,{color:ink});
  ctx.restore();
}

export async function renderCustomPostcard(photo,{document:doc=globalThis.document,batch,frameStyle,scoreBadge,chapterStamp}={}) {
  let image, bitmap, url, canvas;
  try {
    const view = doc.defaultView;
    if (typeof view.createImageBitmap==='function') {
      try { bitmap = await view.createImageBitmap(photo.blob); } catch { /* Try image decoding below. */ }
    }
    if (bitmap) image = bitmap;
    else {
      image = new view.Image();
      url = view.URL.createObjectURL(photo.blob);
      image.src = url;
      await image.decode();
    }
    const width = image.naturalWidth ?? image.width;
    const height = image.naturalHeight ?? image.height;
    if (!(width > 0 && height > 0)) throw new Error(t('照片尺寸无效'));
    await doc.fonts?.ready;
    canvas = doc.createElement('canvas');
    canvas.width = batch ? Math.max(1,Math.round(1600*width/Math.max(width,height))) : 1600;
    canvas.height = batch ? Math.max(1,Math.round(1600*height/Math.max(width,height))) : 1060;
    // A 16:9 long edge of 1600 also gives an exact integer height of 900.
    const context = canvas.getContext('2d');
    if (!context) throw new Error(t('无法创建明信片画布'));
    if (batch) drawBatchPostcard(context,image,width,height,batch);
    else drawSinglePostcard(context,image,width,height,photo);
    decoratePostcard(context,frameStyle,scoreBadge,chapterStamp);

    return await new Promise((resolve,reject)=>canvas.toBlob(blob=>{
      if (blob?.size && blob.type==='image/png') resolve(blob);
      else reject(new Error(t('明信片 PNG 编码失败')));
    },'image/png'));
  } finally {
    bitmap?.close();
    if (url) doc.defaultView.URL.revokeObjectURL(url);
    if (canvas) canvas.width = canvas.height = 0;
  }
}

function drawSinglePostcard(context,image,width,height,photo) {
    context.fillStyle = '#f4eee0';
    context.fillRect(0,0,1600,1060);

    const landscape = width > height;
    const photoBox = landscape ? {x:56,y:56,width:1488,height:776} : {x:56,y:56,width:944,height:948};
    drawPhoto(context,image,width,height,photoBox);
    const text = getPostcardText(photo);
    const x = landscape ? 56 : 1040, w = landscape ? 1328 : 504;
    const y = landscape ? 838 : 240;
    drawText(context,text.locationLabel,x,y,w,landscape ? 28 : 40,{color:'#775c42'});
    drawText(context,text.location,x,y+(landscape ? 28 : 44),w,landscape ? 56 : 96,{maxHeight:.8});
    const captionY = y+(landscape ? 84 : 160);
    const lineHeight = landscape ? 25 : 42;
    if (text.caption) {
      const lines = wrapCaption(context,text.caption,w-28,lineHeight*.68);
      const fittedHeight = Math.min(lineHeight,(landscape ? 59 : 350)/lines.length);
      lines.forEach((line,index)=>drawText(context,line,x,captionY+index*fittedHeight,w,fittedHeight,{weight:400,maxHeight:.68}));
    }
    drawText(context,[text.dateLabel,text.timeLabel,text.weatherLabel].filter(Boolean).join(' · '),
      x,landscape ? 984 : 790,w,34,{weight:400,color:'#775c42'});
    drawSeal(context);
}
