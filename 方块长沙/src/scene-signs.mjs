import * as THREE from 'three';
import {canvasFont,drawFittedText,fontStack} from './typography.mjs';

function estimateTextWidth(text,fontSize){
 let width=0;
 for(const ch of String(text)){
  const code=ch.codePointAt(0);
  if(code>=0x2e80)width+=fontSize;
  else if(ch===' '||ch==='.'||ch===','||ch===':'||ch===';'||ch==='!'||ch==='|'||ch==='i'||ch==='l'||ch==='I')width+=fontSize*.35;
  else if(code>=0x41&&code<=0x5a||code>=0x30&&code<=0x39)width+=fontSize*.62;
  else width+=fontSize*.58;
 }
 return Math.max(1,width);
}

// Board dimensions are metres. Cap both canvas axes together so long signs
// retain the same glyph proportions instead of stretching a fixed bitmap.
export function signCanvasSize(width,height,{heightPixels=256,maxDimension=4096}={}){
 if(![width,height,heightPixels,maxDimension].every(n=>Number.isFinite(n)&&n>0)||maxDimension<1)throw new RangeError('Invalid scene sign dimensions');
 const scale=Math.min(heightPixels/height,maxDimension/Math.max(width,height));
 return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
}

// Compute a tightly-wrapped canvas size for text while preserving the exact
// glyph pixel height of the full board (signCanvasSize + maxHeight).
export function createTightSignLayout({text,width,height,heightPixels=256,padding=16,maxHeight=.62,weight=600,maxDimension=4096,fontFamily,doc=globalThis.document}={}){
 const boardSize=signCanvasSize(width,height,{heightPixels,maxDimension});
 const family=fontFamily??fontStack(doc);
 const pad=Math.max(0,Number.isFinite(padding)?padding:0);
 const str=String(text??'');
 let textPixelHeight=boardSize.height*maxHeight;
 const font=canvasFont(textPixelHeight,weight,doc,family);
 let measuredWidth=0;
 const probeCanvas=doc?.createElement?.('canvas');
 const probeCtx=probeCanvas?.getContext?.('2d');
 if(probeCtx&&typeof probeCtx.measureText==='function'){
  probeCtx.font=font;
  const m=probeCtx.measureText(str);
  if(m&&Number.isFinite(m.width)&&m.width>0)measuredWidth=m.width;
 }
 if(!(measuredWidth>0))measuredWidth=estimateTextWidth(str,textPixelHeight);
 const rawW=measuredWidth+pad*2;
 if(rawW>maxDimension){
  const shrink=Math.max(1,maxDimension-pad*2)/Math.max(1,measuredWidth);
  textPixelHeight*=shrink;
  measuredWidth*=shrink;
 }
 const canvasWidth=Math.min(maxDimension,Math.max(1,Math.ceil(measuredWidth+pad*2)));
 const canvasHeight=Math.min(maxDimension,Math.max(1,Math.ceil(textPixelHeight+pad*2)));
 const pxPerMeter=boardSize.height/height;
 return {
  canvasWidth,
  canvasHeight,
  patchWidthMeters:canvasWidth/pxPerMeter,
  patchHeightMeters:canvasHeight/pxPerMeter,
  textPixelHeight,
  padding:pad,
  weight,
  font:canvasFont(textPixelHeight,weight,doc,family),
  fontFamily:family,
  boardWidthMeters:width,
  boardHeightMeters:height,
  boardCanvasWidth:boardSize.width,
  boardCanvasHeight:boardSize.height,
 };
}

export function createTightSceneSignTexture(text,{width,height,heightPixels=256,padding=16,maxHeight=.62,maxDimension=4096,background=null,color='#fff1cb',weight=600,anisotropy=4,fontFamily,doc=globalThis.document,pool=null,fontGeneration=0}={}){
 const layout=createTightSignLayout({text,width,height,heightPixels,padding,maxHeight,weight,maxDimension,fontFamily,doc});
 const create=()=>{
  const canvas=doc.createElement('canvas');
  canvas.width=layout.canvasWidth;
  canvas.height=layout.canvasHeight;
  const context=canvas.getContext('2d');
  if(background!=null){context.fillStyle=background;context.fillRect(0,0,canvas.width,canvas.height);}
  context.font=layout.font;
  context.fillStyle=color;
  context.textAlign='center';
  context.textBaseline='middle';
  context.fillText(String(text??''),canvas.width/2,canvas.height*.52);
  const texture=new THREE.CanvasTexture(canvas);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.magFilter=THREE.LinearFilter;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.anisotropy=anisotropy;
  texture.userData.sign={text:String(text??''),width,height,canvasWidth:canvas.width,canvasHeight:canvas.height,fontSize:layout.textPixelHeight,font:layout.font};
  texture.userData.tightSign=layout;
  return texture;
 };
 let texture;
 if(!pool){
  texture=create();
 }else{
  texture=pool.acquireTexture({
   type:'scene-sign-tight',
   text:String(text??''),
   style:{background,color,weight,padding:layout.padding,maxHeight,family:layout.fontFamily},
   fontGeneration,
   width:layout.canvasWidth,
   height:layout.canvasHeight,
   colorSpace:THREE.SRGBColorSpace,
   magFilter:THREE.LinearFilter,
   minFilter:THREE.LinearMipmapLinearFilter,
   anisotropy,
   meta:{width,height,heightPixels,patchWidthMeters:layout.patchWidthMeters,patchHeightMeters:layout.patchHeightMeters},
  },create).texture;
 }
 return {
  texture,
  canvasWidth:layout.canvasWidth,
  canvasHeight:layout.canvasHeight,
  patchWidthMeters:layout.patchWidthMeters,
  patchHeightMeters:layout.patchHeightMeters,
  textPixelHeight:layout.textPixelHeight,
 };
}
export function createSceneSignTexture(text,{width,height,background=null,color='#fff1cb',weight=600,padding=.12,maxHeight=.62,anisotropy=4,doc=globalThis.document,pool=null,fontGeneration=0}={}){
 const size=signCanvasSize(width,height);
 const create=()=>{
  const canvas=doc.createElement('canvas');canvas.width=size.width;canvas.height=size.height;
  const context=canvas.getContext('2d');if(background!=null){context.fillStyle=background;context.fillRect(0,0,canvas.width,canvas.height);}
  const {font,size:fontSize}=drawFittedText(context,text,{width:canvas.width,height:canvas.height,color,weight,padding,maxHeight});
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearMipmapLinearFilter;texture.anisotropy=anisotropy;
  texture.userData.sign={text:String(text),width,height,canvasWidth:canvas.width,canvasHeight:canvas.height,fontSize,font};
  return texture;
 };
 if(!pool)return create();
 const family=fontStack(doc);
 const {texture}=pool.acquireTexture({
  type:'scene-sign',
  text:String(text),
  style:{background,color,weight,padding,maxHeight,family},
  fontGeneration,
  width:size.width,
  height:size.height,
  colorSpace:THREE.SRGBColorSpace,
  magFilter:THREE.LinearFilter,
  minFilter:THREE.LinearMipmapLinearFilter,
  anisotropy,
  meta:{width,height},
 },create);
 return texture;
}
