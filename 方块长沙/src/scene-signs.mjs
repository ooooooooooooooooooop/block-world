import * as THREE from 'three';
import {drawFittedText,fontStack} from './typography.mjs';

// Board dimensions are metres. Cap both canvas axes together so long signs
// retain the same glyph proportions instead of stretching a fixed bitmap.
export function signCanvasSize(width,height,{heightPixels=256,maxDimension=4096}={}){
 if(![width,height,heightPixels,maxDimension].every(n=>Number.isFinite(n)&&n>0)||maxDimension<1)throw new RangeError('Invalid scene sign dimensions');
 const scale=Math.min(heightPixels/height,maxDimension/Math.max(width,height));
 return {width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))};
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
